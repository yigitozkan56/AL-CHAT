import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  setDoc,
  where,
} from 'firebase/firestore';
import {
  decryptMessage,
  deriveConversationCrypto,
  encryptMessage,
  generateRawAesKeyBase64,
  importRawAesKeyBase64,
  sha256Hex,
} from './crypto.js';
import {
  getGroupById,
  getMessageById,
  getMessagesByConversation,
  markReceivedReadSent,
  patchMessageById,
  saveGroup,
  saveMessage,
  updateMessageStatus,
} from './db.js';
import { db } from './firebase-config.js';
import { log } from './logger.js';

function encodeEnvelope(envelope) {
  return JSON.stringify({ __alchat: 2, ...envelope });
}

function decodeEnvelope(plaintext) {
  try {
    const parsed = JSON.parse(plaintext);
    if (parsed && parsed.__alchat === 2 && parsed.kind) {
      return parsed;
    }
  } catch {
    // Legacy plain string message
  }
  return { kind: 'text', text: plaintext };
}

function previewTextForEnvelope(env) {
  switch (env.kind) {
    case 'image':
      return env.caption ? `📷 ${env.caption}` : '📷 Fotoğraf';
    case 'voice':
      return `🎤 Sesli not (${env.durationSec || 0}s)`;
    case 'poll':
      return `📊 Anket: ${env.question}`;
    default:
      return env.text || '';
  }
}

/**
 * Send a structured E2EE payload (`text`, `image`, `voice`, `poll`, `react`, `edit`, `delete`, `pin`, etc.)
 * to a 1:1 peer via `ephemeral_messages`.
 */
export async function sendEphemeralPayload({
  currentUser,
  peerUser,
  envelope,
  saveLocally = true,
  messageId = crypto.randomUUID(),
}) {
  const { conversationHash, key } = await deriveConversationCrypto(
    currentUser.uid,
    peerUser.uid
  );

  const serialized = encodeEnvelope(envelope);
  const { ciphertext, iv } = await encryptMessage(key, serialized);
  const timestamp = Date.now();

  let localRecord = null;
  if (saveLocally) {
    localRecord = {
      id: messageId,
      conversationHash,
      senderUid: currentUser.uid,
      receiverUid: peerUser.uid,
      kind: envelope.kind || 'text',
      text: previewTextForEnvelope(envelope),
      mediaDataUrl: envelope.mediaDataUrl || null,
      caption: envelope.caption || '',
      durationSec: envelope.durationSec || 0,
      poll: envelope.poll || null,
      replyTo: envelope.replyTo || null,
      forwarded: Boolean(envelope.forwarded),
      expiresAt: envelope.expiresAt || null,
      reactions: {},
      pinned: false,
      edited: false,
      deleted: false,
      timestamp,
      direction: 'sent',
      status: 'sent',
      iv,
    };

    await saveMessage(currentUser.uid, localRecord);
    log('IDB', `Saved local ${localRecord.kind} message (status=sent)`, {
      id: messageId,
    });
  }

  await setDoc(doc(db, 'ephemeral_messages', messageId), {
    messageId,
    conversationHash,
    senderUid: currentUser.uid,
    receiverUid: peerUser.uid,
    ciphertext,
    iv,
    createdAt: timestamp,
  });

  log('FIRESTORE', 'Uploaded encrypted ephemeral payload', {
    docId: messageId,
    kind: envelope.kind,
    receiverUid: peerUser.uid,
  });

  return localRecord;
}

/**
 * Convenience helper for plain/formatted text messages.
 */
export async function sendEphemeralMessage({
  currentUser,
  peerUser,
  text,
  replyTo = null,
  expiresAt = null,
  forwarded = false,
}) {
  return sendEphemeralPayload({
    currentUser,
    peerUser,
    envelope: {
      kind: 'text',
      text,
      replyTo,
      expiresAt,
      forwarded,
    },
  });
}

/**
 * Create an E2EE group and distribute the shared 256-bit groupKey to all members via 1:1 E2EE.
 */
export async function createE2eeGroup({
  currentUser,
  currentProfile,
  name,
  members,
  disappearingSec = 0,
}) {
  const groupId = crypto.randomUUID();
  const groupHash = await sha256Hex(`group:${groupId}`);
  const groupKeyB64 = generateRawAesKeyBase64();

  const memberList = [
    {
      uid: currentUser.uid,
      name: currentProfile?.displayName || currentUser.displayName || 'Kurucu',
      username: currentProfile?.username || '',
      alchatId: currentProfile?.alchatId || '',
      role: 'admin',
    },
    ...members.map((m) => ({
      uid: m.uid,
      name: m.displayName || m.username || m.alchatId || m.uid.slice(0, 6),
      username: m.username || '',
      alchatId: m.alchatId || '',
      role: 'member',
    })),
  ];

  const groupRecord = {
    groupId,
    conversationHash: groupHash,
    name: name.trim(),
    adminUid: currentUser.uid,
    members: memberList,
    groupKeyB64,
    disappearingSec,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };

  await saveGroup(currentUser.uid, groupRecord);
  log('CRYPTO', 'Created E2EE group & 256-bit group key', {
    groupId,
    memberCount: memberList.length,
  });

  // Fan out group invite + key over pairwise E2EE channels
  await Promise.all(
    members.map((m) =>
      sendEphemeralPayload({
        currentUser,
        peerUser: m,
        saveLocally: false,
        envelope: {
          kind: 'group_invite',
          group: groupRecord,
        },
      })
    )
  );

  return groupRecord;
}

/**
 * Rotate group key when removing a member so removed users cannot decrypt future messages.
 */
export async function rotateGroupKeyAndRemoveMember({
  currentUser,
  group,
  removeUid,
}) {
  const nextMembers = group.members.filter((m) => m.uid !== removeUid);
  const nextKeyB64 = generateRawAesKeyBase64();
  const updatedGroup = {
    ...group,
    members: nextMembers,
    groupKeyB64: nextKeyB64,
    updatedAt: Date.now(),
  };

  await saveGroup(currentUser.uid, updatedGroup);
  log('CRYPTO', 'Rotated E2EE group key after member removal', {
    groupId: group.groupId,
    removedUid: removeUid,
  });

  await Promise.all(
    nextMembers
      .filter((m) => m.uid !== currentUser.uid)
      .map((m) =>
        sendEphemeralPayload({
          currentUser,
          peerUser: m,
          saveLocally: false,
          envelope: {
            kind: 'group_key_rotate',
            group: updatedGroup,
          },
        })
      )
  );

  return updatedGroup;
}

/**
 * Encrypt a group message ONCE with the shared groupKey and fan-out-on-write to each member.
 */
export async function sendGroupPayload({
  currentUser,
  currentProfile,
  group,
  innerEnvelope,
  saveLocally = true,
  messageId = crypto.randomUUID(),
}) {
  const groupKey = await importRawAesKeyBase64(group.groupKeyB64);
  const senderLabel =
    currentProfile?.displayName ||
    currentUser.displayName ||
    currentProfile?.username ||
    'Üye';

  const groupContent = encodeEnvelope({
    ...innerEnvelope,
    senderName: senderLabel,
  });

  const { ciphertext: innerCiphertext, iv: innerIv } = await encryptMessage(
    groupKey,
    groupContent
  );

  const timestamp = Date.now();
  let localRecord = null;
  if (saveLocally) {
    localRecord = {
      id: messageId,
      groupId: group.groupId,
      conversationHash: group.conversationHash,
      senderUid: currentUser.uid,
      senderName: senderLabel,
      receiverUid: group.groupId,
      kind: innerEnvelope.kind || 'text',
      text: previewTextForEnvelope(innerEnvelope),
      mediaDataUrl: innerEnvelope.mediaDataUrl || null,
      caption: innerEnvelope.caption || '',
      durationSec: innerEnvelope.durationSec || 0,
      poll: innerEnvelope.poll || null,
      replyTo: innerEnvelope.replyTo || null,
      forwarded: Boolean(innerEnvelope.forwarded),
      expiresAt: innerEnvelope.expiresAt || null,
      reactions: {},
      pinned: false,
      edited: false,
      deleted: false,
      timestamp,
      direction: 'sent',
      status: 'delivered',
    };
    await saveMessage(currentUser.uid, localRecord);
  }

  const otherMembers = (group.members || []).filter((m) => m.uid !== currentUser.uid);
  await Promise.all(
    otherMembers.map((member) =>
      sendEphemeralPayload({
        currentUser,
        peerUser: member,
        saveLocally: false,
        envelope: {
          kind: 'group_msg',
          groupId: group.groupId,
          messageId,
          innerCiphertext,
          innerIv,
          timestamp,
        },
      })
    )
  );

  await saveGroup(currentUser.uid, { ...group, updatedAt: timestamp });
  return localRecord;
}

/**
 * Send an ephemeral delivery or read receipt back to the original sender.
 */
export async function sendEphemeralReceipt({
  currentUser,
  peerUid,
  conversationHash,
  messageId,
  status,
}) {
  const receiptId = crypto.randomUUID();
  await setDoc(doc(db, 'ephemeral_receipts', receiptId), {
    receiptId,
    messageId,
    conversationHash,
    senderUid: currentUser.uid,
    receiverUid: peerUid,
    status,
    createdAt: Date.now(),
  });
  log('FIRESTORE', `Sent ephemeral ${status} receipt`, {
    receiptId,
    messageId,
    receiverUid: peerUid,
  });
}

/**
 * Send `read` receipts for any unread received messages (respecting read-receipt privacy toggle).
 */
export async function markConversationRead(
  currentUser,
  peerUid,
  conversationHash,
  allowReadReceipts = true
) {
  if (!currentUser || !peerUid || !conversationHash || !allowReadReceipts) return 0;
  const messages = await getMessagesByConversation(currentUser.uid, conversationHash);
  const unreadReceived = messages.filter(
    (m) => m.direction === 'received' && !m.readReceiptSent
  );
  if (unreadReceived.length === 0) return 0;

  await markReceivedReadSent(
    currentUser.uid,
    unreadReceived.map((m) => m.id)
  );

  await Promise.all(
    unreadReceived.map((m) =>
      sendEphemeralReceipt({
        currentUser,
        peerUid,
        conversationHash,
        messageId: m.id,
        status: 'read',
      }).catch((err) => {
        log('ERROR', `Failed sending read receipt for ${m.id}`, err);
      })
    )
  );

  return unreadReceived.length;
}

async function applyControlEnvelope(uid, env, senderUid) {
  if (env.kind === 'react') {
    return patchMessageById(uid, env.targetId, (msg) => {
      const reactions = { ...(msg.reactions || {}) };
      const users = new Set(reactions[env.emoji] || []);
      if (users.has(senderUid)) {
        users.delete(senderUid);
      } else {
        users.add(senderUid);
      }
      if (users.size === 0) {
        delete reactions[env.emoji];
      } else {
        reactions[env.emoji] = [...users];
      }
      return { ...msg, reactions };
    });
  }

  if (env.kind === 'edit') {
    return patchMessageById(uid, env.targetId, (msg) => ({
      ...msg,
      text: env.newText,
      edited: true,
      editedAt: env.editedAt || Date.now(),
    }));
  }

  if (env.kind === 'delete') {
    return patchMessageById(uid, env.targetId, (msg) => ({
      ...msg,
      text: 'Bu mesaj silindi',
      mediaDataUrl: null,
      poll: null,
      deleted: true,
    }));
  }

  if (env.kind === 'pin') {
    return patchMessageById(uid, env.targetId, (msg) => ({
      ...msg,
      pinned: Boolean(env.pinned),
    }));
  }

  if (env.kind === 'poll_vote') {
    return patchMessageById(uid, env.targetId, (msg) => {
      if (!msg.poll) return null;
      const nextOptions = msg.poll.options.map((opt) => {
        const voters = new Set(opt.votes || []);
        if (opt.id === env.optionId) {
          if (voters.has(senderUid)) voters.delete(senderUid);
          else voters.add(senderUid);
        } else if (!msg.poll.multiSelect) {
          voters.delete(senderUid);
        }
        return { ...opt, votes: [...voters] };
      });
      return { ...msg, poll: { ...msg.poll, options: nextOptions } };
    });
  }

  return null;
}

export async function applyLocalControlAction({
  currentUser,
  peerOrGroup,
  isGroup,
  currentProfile,
  envelope,
}) {
  await applyControlEnvelope(currentUser.uid, envelope, currentUser.uid);
  if (isGroup) {
    await sendGroupPayload({
      currentUser,
      currentProfile,
      group: peerOrGroup,
      innerEnvelope: envelope,
      saveLocally: false,
    });
  } else {
    await sendEphemeralPayload({
      currentUser,
      peerUser: peerOrGroup,
      envelope,
      saveLocally: false,
    });
  }
}

/**
 * Listen for incoming documents in `ephemeral_messages`, decode pairwise or group E2EE payloads,
 * update IndexedDB, immediately delete from Firestore, and emit receipts.
 */
export function subscribeEphemeralMessages(currentUser, optionsOrCallback) {
  const opts =
    typeof optionsOrCallback === 'function'
      ? { onMessageReceived: optionsOrCallback, isConversationOpen: () => false }
      : optionsOrCallback;

  const processingIds = new Set();

  const q = query(
    collection(db, 'ephemeral_messages'),
    where('receiverUid', '==', currentUser.uid)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      for (const change of snapshot.docChanges()) {
        if (change.type !== 'added') continue;

        const docSnap = change.doc;
        if (processingIds.has(docSnap.id)) continue;
        processingIds.add(docSnap.id);

        (async () => {
          const data = docSnap.data();

          // Enforce local block list immediately
          if (opts.isSenderBlocked?.(data.senderUid)) {
            await deleteDoc(docSnap.ref);
            log('FIRESTORE', 'Ignored & deleted message from blocked sender', {
              senderUid: data.senderUid,
            });
            return;
          }

          const { conversationHash, key } = await deriveConversationCrypto(
            data.senderUid,
            currentUser.uid
          );

          const plaintext = await decryptMessage(key, data.ciphertext, data.iv);
          const env = decodeEnvelope(plaintext);

          await deleteDoc(docSnap.ref);
          log('FIRESTORE', 'Decrypted & deleted ephemeral_messages doc', {
            docId: docSnap.id,
            kind: env.kind,
          });

          // Handle group invite / key rotation
          if (env.kind === 'group_invite' || env.kind === 'group_key_rotate') {
            if (env.group?.groupId) {
              await saveGroup(currentUser.uid, {
                ...env.group,
                updatedAt: Date.now(),
              });
              log('CRYPTO', `Stored E2EE group (${env.kind})`, {
                groupId: env.group.groupId,
                name: env.group.name,
              });
              opts.onGroupUpdated?.(env.group);
            }
            return;
          }

          // Handle E2EE group message
          if (env.kind === 'group_msg') {
            const group = await getGroupById(currentUser.uid, env.groupId);
            if (!group?.groupKeyB64) {
              log('ERROR', 'Received group_msg for unknown group', {
                groupId: env.groupId,
              });
              return;
            }
            const groupKey = await importRawAesKeyBase64(group.groupKeyB64);
            const innerPlain = await decryptMessage(
              groupKey,
              env.innerCiphertext,
              env.innerIv
            );
            const innerEnv = decodeEnvelope(innerPlain);

            if (['react', 'edit', 'delete', 'pin', 'poll_vote'].includes(innerEnv.kind)) {
              await applyControlEnvelope(currentUser.uid, innerEnv, data.senderUid);
              opts.onMutation?.(group.conversationHash);
              return;
            }

            const existingMsg = await getMessageById(currentUser.uid, env.messageId);
            if (existingMsg) return;

            const localRecord = {
              id: env.messageId,
              groupId: group.groupId,
              conversationHash: group.conversationHash,
              senderUid: data.senderUid,
              senderName: innerEnv.senderName || data.senderUid.slice(0, 6),
              receiverUid: group.groupId,
              kind: innerEnv.kind || 'text',
              text: previewTextForEnvelope(innerEnv),
              mediaDataUrl: innerEnv.mediaDataUrl || null,
              caption: innerEnv.caption || '',
              durationSec: innerEnv.durationSec || 0,
              poll: innerEnv.poll || null,
              replyTo: innerEnv.replyTo || null,
              forwarded: Boolean(innerEnv.forwarded),
              expiresAt: innerEnv.expiresAt || null,
              reactions: {},
              pinned: false,
              edited: false,
              deleted: false,
              timestamp: env.timestamp || data.createdAt || Date.now(),
              direction: 'received',
              status: 'read',
            };

            await saveMessage(currentUser.uid, localRecord);
            await saveGroup(currentUser.uid, { ...group, updatedAt: Date.now() });
            opts.onMessageReceived?.(localRecord, { isGroup: true, group });
            return;
          }

          // Handle 1:1 control actions
          if (['react', 'edit', 'delete', 'pin', 'poll_vote'].includes(env.kind)) {
            await applyControlEnvelope(currentUser.uid, env, data.senderUid);
            opts.onMutation?.(conversationHash);
            return;
          }

          // Regular 1:1 message
          const existingMsg = await getMessageById(
            currentUser.uid,
            data.messageId || docSnap.id
          );
          if (existingMsg) return;

          const isOpen = Boolean(opts.isConversationOpen?.(data.senderUid));
          const allowRead = opts.shouldSendReadReceipts?.() ?? true;
          const receiptStatus = isOpen && allowRead ? 'read' : 'delivered';

          const localRecord = {
            id: data.messageId || docSnap.id,
            conversationHash,
            senderUid: data.senderUid,
            receiverUid: currentUser.uid,
            kind: env.kind || 'text',
            text: previewTextForEnvelope(env),
            mediaDataUrl: env.mediaDataUrl || null,
            caption: env.caption || '',
            durationSec: env.durationSec || 0,
            poll: env.poll || null,
            replyTo: env.replyTo || null,
            forwarded: Boolean(env.forwarded),
            expiresAt: env.expiresAt || null,
            reactions: {},
            pinned: false,
            edited: false,
            deleted: false,
            timestamp: data.createdAt || Date.now(),
            direction: 'received',
            status: receiptStatus,
            readReceiptSent: receiptStatus === 'read',
            iv: data.iv,
          };

          await saveMessage(currentUser.uid, localRecord);
          log('IDB', `Saved decrypted ${localRecord.kind} message locally`, {
            id: localRecord.id,
          });

          await sendEphemeralReceipt({
            currentUser,
            peerUid: data.senderUid,
            conversationHash,
            messageId: localRecord.id,
            status: receiptStatus,
          });

          opts.onMessageReceived?.(localRecord, { isGroup: false });
        })()
          .catch((err) => {
            log('ERROR', `Failed handling ephemeral message ${docSnap.id}`, err);
          })
          .finally(() => {
            processingIds.delete(docSnap.id);
          });
      }
    },
    (err) => {
      log('ERROR', 'ephemeral_messages listener failed', err);
    }
  );
}

/**
 * Listen for incoming `ephemeral_receipts` (`delivered` / `read`),
 * update local IndexedDB message status, and immediately delete the Firestore receipt doc.
 */
export function subscribeEphemeralReceipts(currentUser, onReceiptUpdated) {
  const processingIds = new Set();

  const q = query(
    collection(db, 'ephemeral_receipts'),
    where('receiverUid', '==', currentUser.uid)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      for (const change of snapshot.docChanges()) {
        if (change.type !== 'added') continue;

        const docSnap = change.doc;
        if (processingIds.has(docSnap.id)) continue;
        processingIds.add(docSnap.id);

        (async () => {
          const data = docSnap.data();
          const updated = await updateMessageStatus(
            currentUser.uid,
            data.messageId,
            data.status
          );
          log('IDB', `Updated message status -> ${data.status}`, {
            messageId: data.messageId,
          });

          await deleteDoc(docSnap.ref);
          log('FIRESTORE', 'Deleted ephemeral_receipts doc immediately', {
            receiptId: docSnap.id,
          });

          onReceiptUpdated?.(updated || data);
        })()
          .catch((err) => {
            log('ERROR', `Failed handling receipt ${docSnap.id}`, err);
          })
          .finally(() => {
            processingIds.delete(docSnap.id);
          });
      }
    },
    (err) => {
      log('ERROR', 'ephemeral_receipts listener failed', err);
    }
  );
}

// ===============================================================
// Ephemeral Typing Indicator (Not stored in message DB)
// ===============================================================

export async function setTypingState({
  currentUser,
  peerUid,
  conversationHash,
  typing,
}) {
  if (!currentUser || !peerUid || !conversationHash) return;
  const typingId = `${currentUser.uid}_${peerUid}`;
  const ref = doc(db, 'typing', typingId);
  try {
    if (typing) {
      await setDoc(ref, {
        typingId,
        conversationHash,
        senderUid: currentUser.uid,
        receiverUid: peerUid,
        typing: true,
        updatedAt: Date.now(),
      });
    } else {
      await deleteDoc(ref);
    }
  } catch {
    // Ephemeral typing is best-effort and degrades gracefully under load
  }
}

export function subscribeTyping(currentUser, conversationHash, onTypingChange) {
  if (!currentUser || !conversationHash) return () => {};
  const q = query(
    collection(db, 'typing'),
    where('receiverUid', '==', currentUser.uid)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      let isTyping = false;
      const now = Date.now();
      snapshot.forEach((docSnap) => {
        const d = docSnap.data();
        if (
          d.conversationHash === conversationHash &&
          d.typing &&
          now - (d.updatedAt || 0) < 10000
        ) {
          isTyping = true;
        }
      });
      onTypingChange(isTyping);
    },
    () => {
      onTypingChange(false);
    }
  );
}
