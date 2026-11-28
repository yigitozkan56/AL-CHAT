import { decryptWithPassphrase, encryptWithPassphrase } from './crypto.js';
import {
  bulkImportContacts,
  bulkImportGroups,
  bulkImportMessages,
  bulkImportScheduledMessages,
  getAllContacts,
  getAllGroups,
  getAllMessages,
  getAllScheduledMessages,
} from './db.js';
import { log } from './logger.js';

const BACKUP_FILE_NAME = 'alchat_backup.json';
const DRIVE_FILES_URL = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_URL = 'https://www.googleapis.com/upload/drive/v3/files';

async function parseErrorResponse(res, fallbackMessage) {
  let detail = '';
  try {
    const json = await res.json();
    detail = json?.error?.message || JSON.stringify(json);
  } catch {
    detail = await res.text().catch(() => '');
  }

  if (res.status === 401) {
    throw new Error(
      'Google Drive token expired or unauthorized (401). Click "Drive Token Yenile" to re-authorize.'
    );
  }
  throw new Error(`${fallbackMessage} (${res.status}): ${detail}`);
}

async function findBackupFile(accessToken) {
  const query = `name='${BACKUP_FILE_NAME}' and trashed=false`;
  const url = `${DRIVE_FILES_URL}?spaces=appDataFolder&q=${encodeURIComponent(
    query
  )}&fields=files(id,name,modifiedTime,size)`;

  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!res.ok) {
    await parseErrorResponse(res, 'Drive list appDataFolder failed');
  }

  const data = await res.json();
  return data.files?.[0] || null;
}

/**
 * Backup IndexedDB messages, Rehber contacts, and E2EE groups to `alchat_backup.json`.
 * If `passphrase` is provided, encrypts the entire JSON payload with PBKDF2 + AES-256-GCM.
 */
export async function backupToDrive(uid, accessToken, passphrase = '') {
  if (!accessToken) {
    throw new Error('Google Drive erişim anahtarı eksik. Google ile bağlanın.');
  }

  const [messages, contacts, groups, scheduledMessages] = await Promise.all([
    getAllMessages(uid),
    getAllContacts(uid),
    getAllGroups(uid),
    getAllScheduledMessages(uid),
  ]);

  const rawPayload = {
    version: 4,
    uid,
    exportedAt: new Date().toISOString(),
    count: messages.length,
    contactsCount: contacts.length,
    groupsCount: groups.length,
    scheduledCount: scheduledMessages.length,
    messages,
    contacts,
    groups,
    scheduledMessages,
  };

  let bodyObj = rawPayload;
  if (passphrase && passphrase.trim()) {
    const encryptedEnvelope = await encryptWithPassphrase(
      JSON.stringify(rawPayload),
      passphrase.trim()
    );
    bodyObj = {
      version: 4,
      uid,
      exportedAt: rawPayload.exportedAt,
      ...encryptedEnvelope,
    };
    log('CRYPTO', 'Encrypted Drive backup with PBKDF2 + AES-256-GCM passphrase');
  }

  const bodyJson = JSON.stringify(bodyObj, null, 2);

  log('DRIVE', 'Checking existing backup in appDataFolder...', {
    messageCount: messages.length,
    contactsCount: contacts.length,
    groupsCount: groups.length,
    encrypted: Boolean(passphrase && passphrase.trim()),
  });
  const existing = await findBackupFile(accessToken);

  let res;
  let action;

  if (existing) {
    action = 'updated';
    res = await fetch(`${DRIVE_UPLOAD_URL}/${existing.id}?uploadType=media`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: bodyJson,
    });
  } else {
    action = 'created';
    const boundary = `alchat_${crypto.randomUUID()}`;
    const metadata = JSON.stringify({
      name: BACKUP_FILE_NAME,
      parents: ['appDataFolder'],
    });

    const multipartBody =
      `--${boundary}\r\n` +
      `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${metadata}\r\n` +
      `--${boundary}\r\n` +
      `Content-Type: application/json\r\n\r\n` +
      `${bodyJson}\r\n` +
      `--${boundary}--`;

    res = await fetch(`${DRIVE_UPLOAD_URL}?uploadType=multipart`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    });
  }

  if (!res.ok) {
    await parseErrorResponse(res, 'Drive backup upload failed');
  }

  const file = await res.json();
  log('DRIVE', `Backup ${action} in appDataFolder`, {
    fileId: file.id,
    messages: messages.length,
    contacts: contacts.length,
    groups: groups.length,
    scheduled: scheduledMessages.length,
    encrypted: Boolean(passphrase && passphrase.trim()),
    bytes: bodyJson.length,
  });

  return {
    fileId: file.id,
    count: messages.length,
    contactsCount: contacts.length,
    groupsCount: groups.length,
    scheduledCount: scheduledMessages.length,
    encrypted: Boolean(passphrase && passphrase.trim()),
    action,
  };
}

/**
 * Restore messages, Rehber contacts, E2EE groups, and scheduled messages from `alchat_backup.json`.
 */
export async function restoreFromDrive(uid, accessToken, passphrase = '') {
  if (!accessToken) {
    throw new Error('Google Drive erişim anahtarı eksik. Google ile bağlanın.');
  }

  log('DRIVE', 'Searching appDataFolder for backup file...');
  const existing = await findBackupFile(accessToken);

  if (!existing) {
    log('DRIVE', 'No alchat_backup.json found in appDataFolder');
    return { found: false, count: 0, contactsCount: 0, groupsCount: 0, scheduledCount: 0 };
  }

  const res = await fetch(`${DRIVE_FILES_URL}/${existing.id}?alt=media`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!res.ok) {
    await parseErrorResponse(res, 'Drive backup download failed');
  }

  let payload = await res.json();
  if (payload?.encrypted) {
    if (!passphrase || !passphrase.trim()) {
      throw new Error(
        'Bu Drive yedeği şifreli. Geri yüklemek için yedekleme parolasını (passphrase) girin.'
      );
    }
    try {
      const decryptedStr = await decryptWithPassphrase(payload, passphrase.trim());
      payload = JSON.parse(decryptedStr);
      log('CRYPTO', 'Decrypted E2EE Drive backup successfully');
    } catch {
      throw new Error('Yedekleme parolası hatalı veya veri bozuk.');
    }
  }

  const messages = Array.isArray(payload?.messages) ? payload.messages : [];
  const contacts = Array.isArray(payload?.contacts) ? payload.contacts : [];
  const groups = Array.isArray(payload?.groups) ? payload.groups : [];
  const scheduledMessages = Array.isArray(payload?.scheduledMessages)
    ? payload.scheduledMessages
    : [];

  const [importedCount, importedContacts, importedGroups, importedScheduled] =
    await Promise.all([
      bulkImportMessages(uid, messages),
      bulkImportContacts(uid, contacts),
      bulkImportGroups(uid, groups),
      bulkImportScheduledMessages(uid, scheduledMessages),
    ]);

  log('DRIVE', 'Restored backup from appDataFolder into IndexedDB', {
    fileId: existing.id,
    modifiedTime: existing.modifiedTime,
    importedCount,
    importedContacts,
    importedGroups,
    importedScheduled,
  });

  return {
    found: true,
    count: importedCount,
    contactsCount: importedContacts,
    groupsCount: importedGroups,
    scheduledCount: importedScheduled,
    modifiedTime: existing.modifiedTime,
  };
}
