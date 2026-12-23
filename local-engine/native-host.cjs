
'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');

const NATIVE_HOST_NAME = 'com.animacuan.local_engine';

const NODE_EXE = 'C:\\Program Files\\nodejs\\node.exe';
const ENGINE_DIRECTORY = 'E:\\ANIMACUAN\\local-engine';
const SERVER_FILE = 'server.mjs';

const ENGINE_URL = 'http://127.0.0.1:8765';
const HEALTH_URL = `${ENGINE_URL}/health`;

const START_TIMEOUT = 45000;
const CHECK_INTERVAL = 1000;
const MAX_MESSAGE_SIZE = 1024 * 1024;

let inputBuffer = Buffer.alloc(0);
let messageHandled = false;

// ==========================================
// NATIVE MESSAGING PROTOCOL
// ==========================================

function sendResponse(response) {
  const payload = Buffer.from(
    JSON.stringify(response),
    'utf8'
  );

  const header = Buffer.alloc(4);
  header.writeUInt32LE(payload.length, 0);

  const output = Buffer.concat([
    header,
    payload
  ]);

  process.stdout.write(output, () => {
    process.exit(0);
  });
}

function sendError(message) {
  sendResponse({
    ok: false,
    connected: false,
    message: String(message || 'Terjadi kesalahan Native Host.')
  });
}

// ==========================================
// LOCAL ENGINE HEALTH CHECK
// ==========================================

async function checkEngine() {
  try {
    const response = await fetch(HEALTH_URL, {
      method: 'GET',
      cache: 'no-store',
      signal: AbortSignal.timeout(5000)
    });

    if (!response.ok) {
      return false;
    }

    return true;
  } catch (error) {
    return false;
  }
}

async function waitForEngine() {
  const started = Date.now();

  while (Date.now() - started < START_TIMEOUT) {
    if (await checkEngine()) {
      return true;
    }

    await delay(CHECK_INTERVAL);
  }

  return false;
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// ==========================================
// START LOCAL ENGINE
// ==========================================

async function startLocalEngine() {
  // Jika server sudah aktif, jangan jalankan proses kedua.
  if (await checkEngine()) {
    return {
      ok: true,
      connected: true,
      started: false,
      message: 'Local Engine sudah aktif.'
    };
  }

  // Pastikan file utama tersedia.
  const serverPath = `${ENGINE_DIRECTORY}\\${SERVER_FILE}`;

  if (!fs.existsSync(NODE_EXE)) {
    throw new Error(
      `Node.js tidak ditemukan: ${NODE_EXE}`
    );
  }

  if (!fs.existsSync(serverPath)) {
    throw new Error(
      `server.mjs tidak ditemukan: ${serverPath}`
    );
  }

  // Jalankan server sebagai proses terpisah.
  const child = spawn(
    NODE_EXE,
    [serverPath],
    {
      cwd: ENGINE_DIRECTORY,
      detached: true,
      windowsHide: true,
      stdio: 'ignore',
      shell: false,
      env: {
        ...process.env
      }
    }
  );

  // Tangkap kegagalan saat proses dijalankan.
  const spawnError = await new Promise((resolve, reject) => {
    child.once('spawn', () => resolve(null));
    child.once('error', error => reject(error));
  }).catch(error => error);

  if (spawnError) {
    throw new Error(
      `Gagal menjalankan Local Engine: ${spawnError.message}`
    );
  }

  // Lepaskan proses server dari Native Host.
  child.unref();

  // Tunggu sampai API benar-benar siap.
  const ready = await waitForEngine();

  if (!ready) {
    throw new Error(
      'Local Engine tidak merespons dalam batas waktu 45 detik. Periksa server.mjs.'
    );
  }

  return {
    ok: true,
    connected: true,
    started: true,
    message: 'Local Engine berhasil dijalankan dan API siap digunakan.'
  };
}

// ==========================================
// HANDLE CHROME MESSAGE
// ==========================================

async function handleMessage(message) {
  if (!message || typeof message !== 'object') {
    throw new Error('Pesan dari Chrome tidak valid.');
  }

  if (message.action !== 'START_LOCAL_ENGINE') {
    throw new Error(
      `Perintah tidak dikenal: ${message.action || 'kosong'}`
    );
  }

  return await startLocalEngine();
}

// ==========================================
// READ NATIVE MESSAGING INPUT
// ==========================================

async function processInput() {
  if (messageHandled || inputBuffer.length < 4) {
    return;
  }

  const messageLength = inputBuffer.readUInt32LE(0);

  if (messageLength > MAX_MESSAGE_SIZE) {
    messageHandled = true;
    sendError('Ukuran pesan melebihi batas yang diizinkan.');
    return;
  }

  if (inputBuffer.length < 4 + messageLength) {
    return;
  }

  messageHandled = true;

  const payload = inputBuffer.subarray(4, 4 + messageLength);

  try {
    const message = JSON.parse(payload.toString('utf8'));

    const result = await handleMessage(message);

    sendResponse(result);
  } catch (error) {
    console.error(
      `${NATIVE_HOST_NAME}:`,
      error.stack || error.message
    );

    sendError(error.message);
  }
}

process.stdin.on('data', chunk => {
  if (messageHandled) {
    return;
  }

  inputBuffer = Buffer.concat([
    inputBuffer,
    chunk
  ]);

  processInput();
});

process.stdin.on('end', () => {
  if (!messageHandled) {
    sendError('Koneksi Chrome ditutup sebelum pesan diterima lengkap.');
  }
});

process.stdin.on('error', error => {
  console.error('Native Host stdin:', error.message);
  process.exit(1);
});

console.error('ANIMACUAN Native Host siap menerima pesan.');
