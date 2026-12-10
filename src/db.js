const STORE_NAME = 'messages';
const CONTACTS_STORE_NAME = 'contacts';
const GROUPS_STORE_NAME = 'groups';
const SCHEDULED_STORE_NAME = 'scheduled_messages';
const DB_VERSION = 5;
const dbCache = new Map();

const STATUS_RANK = {
  sent: 1,
  delivered: 2,
  read: 3,
};

function dbNameForUser(uid) {
  return `alchat_db_${uid}`;
}

function ensureSchemaStores(db) {
  if (!db.objectStoreNames.contains(STORE_NAME)) {
    const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
    store.createIndex('by_conversationHash', 'conversationHash', { unique: false });
    store.createIndex('by_timestamp', 'timestamp', { unique: false });
  }
  if (!db.objectStoreNames.contains(CONTACTS_STORE_NAME)) {
    const contactStore = db.createObjectStore(CONTACTS_STORE_NAME, { keyPath: 'uid' });
    contactStore.createIndex('by_addedAt', 'addedAt', { unique: false });
  }
  if (!db.objectStoreNames.contains(GROUPS_STORE_NAME)) {
    const groupStore = db.createObjectStore(GROUPS_STORE_NAME, { keyPath: 'groupId' });
    groupStore.createIndex('by_updatedAt', 'updatedAt', { unique: false });
  }
  if (!db.objectStoreNames.contains(SCHEDULED_STORE_NAME)) {
    const schedStore = db.createObjectStore(SCHEDULED_STORE_NAME, { keyPath: 'id' });
    schedStore.createIndex('by_scheduledAt', 'scheduledAt', { unique: false });
  }
}

function hasAllRequiredStores(db) {
  return (
    db.objectStoreNames.contains(STORE_NAME) &&
    db.objectStoreNames.contains(CONTACTS_STORE_NAME) &&
    db.objectStoreNames.contains(GROUPS_STORE_NAME) &&
    db.objectStoreNames.contains(SCHEDULED_STORE_NAME)
  );
}

/**
 * Open (or return cached) IndexedDB database isolated per user UID.
 * Self-heals if an earlier HMR upgrade opened the version without all stores.
 * @param {string} uid
 * @returns {Promise<IDBDatabase>}
 */
export function openUserDb(uid, overrideVersion = null) {
  const cached = dbCache.get(uid);
  if (!overrideVersion && cached && hasAllRequiredStores(cached)) {
    return Promise.resolve(cached);
  }
  if (cached && !hasAllRequiredStores(cached)) {
    cached.close();
    dbCache.delete(uid);
  }

  return new Promise((resolve, reject) => {
    const targetVersion = overrideVersion || DB_VERSION;
    const request = indexedDB.open(dbNameForUser(uid), targetVersion);

    request.onupgradeneeded = (event) => {
      ensureSchemaStores(event.target.result);
    };

    request.onsuccess = () => {
      const db = request.result;
      if (!hasAllRequiredStores(db) && !overrideVersion) {
        const nextVer = db.version + 1;
        db.close();
        openUserDb(uid, nextVer).then(resolve, reject);
        return;
      }
      db.onversionchange = () => {
        db.close();
        dbCache.delete(uid);
      };
      dbCache.set(uid, db);
      resolve(db);
    };

    request.onerror = () => reject(request.error);
  });
}

function runTx(db, storeName, mode, fn) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    const result = fn(store, tx);

    tx.oncomplete = () => {
      if (result instanceof IDBRequest) {
        resolve(result.result);
      } else {
        resolve(result);
      }
    };
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
}

/**
 * Save or update a decrypted message in local IndexedDB.
 */
export async function saveMessage(uid, message) {
  const db = await openUserDb(uid);
  return runTx(db, STORE_NAME, 'readwrite', (store) => store.put(message));
}

export async function getMessageById(uid, messageId) {
  const db = await openUserDb(uid);
  return runTx(db, STORE_NAME, 'readonly', (store) => store.get(messageId));
}

/**
 * Atomically mutate a stored message by ID (for edits, reactions, poll votes, tombstones, pins).
 */
export async function patchMessageById(uid, messageId, mutatorFn) {
  const db = await openUserDb(uid);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const getReq = store.get(messageId);
    let updated = null;

    getReq.onsuccess = () => {
      const existing = getReq.result;
      if (!existing) return;
      const next = mutatorFn({ ...existing });
      if (next) {
        updated = next;
        store.put(updated);
      }
    };

    tx.oncomplete = () => resolve(updated);
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * Advance a message's delivery/read status (`sent` -> `delivered` -> `read`).
 */
export async function updateMessageStatus(uid, messageId, newStatus) {
  const db = await openUserDb(uid);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const getReq = store.get(messageId);
    let updated = null;

    getReq.onsuccess = () => {
      const existing = getReq.result;
      if (!existing) return;
      const curRank = STATUS_RANK[existing.status || 'sent'] || 1;
      const nextRank = STATUS_RANK[newStatus] || 1;
      if (nextRank > curRank) {
        updated = { ...existing, status: newStatus };
        store.put(updated);
      } else {
        updated = existing;
      }
    };

    tx.oncomplete = () => resolve(updated);
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * Mark received messages as having emitted their `read` receipt.
 */
export async function markReceivedReadSent(uid, messageIds) {
  if (!Array.isArray(messageIds) || messageIds.length === 0) return;
  const db = await openUserDb(uid);
  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    for (const id of messageIds) {
      const req = store.get(id);
      req.onsuccess = () => {
        if (req.result) {
          store.put({ ...req.result, readReceiptSent: true, status: 'read' });
        }
      };
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * Purge expired disappearing messages from IndexedDB.
 */
export async function purgeExpiredMessages(uid, nowMs = Date.now()) {
  const all = await getAllMessages(uid);
  const expired = all.filter((m) => typeof m.expiresAt === 'number' && m.expiresAt <= nowMs);
  if (expired.length === 0) return 0;

  const db = await openUserDb(uid);
  await runTx(db, STORE_NAME, 'readwrite', (store) => {
    for (const msg of expired) {
      store.delete(msg.id);
    }
    return expired.length;
  });
  return expired.length;
}

/**
 * Fetch all messages for a specific SHA-256 conversationHash sorted ascending by timestamp.
 */
export async function getMessagesByConversation(uid, conversationHash) {
  const db = await openUserDb(uid);
  const records = await runTx(db, STORE_NAME, 'readonly', (store) => {
    const index = store.index('by_conversationHash');
    return index.getAll(IDBKeyRange.only(conversationHash));
  });
  return records.sort((a, b) => a.timestamp - b.timestamp);
}

/**
 * Fetch all local messages for the user sorted ascending by timestamp.
 */
export async function getAllMessages(uid) {
  const db = await openUserDb(uid);
  const records = await runTx(db, STORE_NAME, 'readonly', (store) => store.getAll());
  return records.sort((a, b) => a.timestamp - b.timestamp);
}

/**
 * Return a Map of conversationHash -> latest message for sidebar previews.
 */
export async function getLastMessagesByConversation(uid) {
  const all = await getAllMessages(uid);
  const map = new Map();
  for (const msg of all) {
    if (msg?.conversationHash) {
      map.set(msg.conversationHash, msg);
    }
  }
  return map;
}

/**
 * Import an array of messages into IndexedDB inside a single transaction.
 */
export async function bulkImportMessages(uid, messages) {
  if (!Array.isArray(messages) || messages.length === 0) return 0;
  const db = await openUserDb(uid);
  await runTx(db, STORE_NAME, 'readwrite', (store) => {
    for (const msg of messages) {
      if (msg && msg.id) {
        store.put(msg);
      }
    }
    return messages.length;
  });
  return messages.length;
}

/**
 * Delete all local messages for a given conversationHash.
 */
export async function clearConversationMessages(uid, conversationHash) {
  const db = await openUserDb(uid);
  const existing = await getMessagesByConversation(uid, conversationHash);
  if (existing.length === 0) return 0;

  await runTx(db, STORE_NAME, 'readwrite', (store) => {
    for (const msg of existing) {
      store.delete(msg.id);
    }
    return existing.length;
  });
  return existing.length;
}

// ===============================================================
// Private Rehber (Contacts) Store
// ===============================================================

export async function saveContact(uid, contact) {
  const db = await openUserDb(uid);
  return runTx(db, CONTACTS_STORE_NAME, 'readwrite', (store) => store.put(contact));
}

export async function getAllContacts(uid) {
  const db = await openUserDb(uid);
  const contacts = await runTx(db, CONTACTS_STORE_NAME, 'readonly', (store) =>
    store.getAll()
  );
  return contacts.sort((a, b) =>
    (a.displayName || a.username || a.alchatId || '').localeCompare(
      b.displayName || b.username || b.alchatId || '',
      'tr'
    )
  );
}

export async function getContactByUid(uid, contactUid) {
  const db = await openUserDb(uid);
  return runTx(db, CONTACTS_STORE_NAME, 'readonly', (store) =>
    store.get(contactUid)
  );
}

export async function deleteContact(uid, contactUid) {
  const db = await openUserDb(uid);
  return runTx(db, CONTACTS_STORE_NAME, 'readwrite', (store) =>
    store.delete(contactUid)
  );
}

export async function bulkImportContacts(uid, contacts) {
  if (!Array.isArray(contacts) || contacts.length === 0) return 0;
  const db = await openUserDb(uid);
  await runTx(db, CONTACTS_STORE_NAME, 'readwrite', (store) => {
    for (const contact of contacts) {
      if (contact && contact.uid) {
        store.put(contact);
      }
    }
    return contacts.length;
  });
  return contacts.length;
}

// ===============================================================
// E2EE Groups Store
// ===============================================================

export async function saveGroup(uid, group) {
  const db = await openUserDb(uid);
  return runTx(db, GROUPS_STORE_NAME, 'readwrite', (store) => store.put(group));
}

export async function getAllGroups(uid) {
  const db = await openUserDb(uid);
  const groups = await runTx(db, GROUPS_STORE_NAME, 'readonly', (store) =>
    store.getAll()
  );
  return groups.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

export async function getGroupById(uid, groupId) {
  const db = await openUserDb(uid);
  return runTx(db, GROUPS_STORE_NAME, 'readonly', (store) =>
    store.get(groupId)
  );
}

export async function deleteGroup(uid, groupId) {
  const db = await openUserDb(uid);
  return runTx(db, GROUPS_STORE_NAME, 'readwrite', (store) =>
    store.delete(groupId)
  );
}

export async function bulkImportGroups(uid, groups) {
  if (!Array.isArray(groups) || groups.length === 0) return 0;
  const db = await openUserDb(uid);
  await runTx(db, GROUPS_STORE_NAME, 'readwrite', (store) => {
    for (const group of groups) {
      if (group && group.groupId) {
        store.put(group);
      }
    }
    return groups.length;
  });
  return groups.length;
}


// ===============================================================
// Scheduled Messages (Zamanlı Mesajlar) Store
// ===============================================================

export async function saveScheduledMessage(uid, record) {
  const db = await openUserDb(uid);
  return runTx(db, SCHEDULED_STORE_NAME, 'readwrite', (store) => store.put(record));
}

export async function getAllScheduledMessages(uid) {
  const db = await openUserDb(uid);
  const items = await runTx(db, SCHEDULED_STORE_NAME, 'readonly', (store) =>
    store.getAll()
  );
  return items.sort((a, b) => (a.scheduledAt || 0) - (b.scheduledAt || 0));
}

export async function deleteScheduledMessage(uid, id) {
  const db = await openUserDb(uid);
  return runTx(db, SCHEDULED_STORE_NAME, 'readwrite', (store) =>
    store.delete(id)
  );
}

export async function bulkImportScheduledMessages(uid, records) {
  if (!Array.isArray(records) || records.length === 0) return 0;
  const db = await openUserDb(uid);
  await runTx(db, SCHEDULED_STORE_NAME, 'readwrite', (store) => {
    for (const item of records) {
      if (item && item.id) {
        store.put(item);
      }
    }
    return records.length;
  });
  return records.length;
}
