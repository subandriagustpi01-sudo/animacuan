import { spawn } from "node:child_process";
import {
  mkdir,
  readFile,
  writeFile,
  rename,
  unlink
} from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

const APP_DIR = path.join(process.env.APPDATA || homedir(), "ANIMACUAN");
const CONFIG_FILE = path.join(APP_DIR, "config.json");
let configMutationQueue = Promise.resolve();

function withConfigMutationLock(task) {
  const next = configMutationQueue.then(task, task);
  configMutationQueue = next.catch(() => {});
  return next;
}

const POWERSHELL_SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$payload = [Console]::In.ReadToEnd() | ConvertFrom-Json
if ($payload.action -eq 'encrypt') {
    $bytes = [Text.Encoding]::UTF8.GetBytes([string]$payload.value)
    $protected = [Security.Cryptography.ProtectedData]::Protect($bytes, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
    [Convert]::ToBase64String($protected)
}
elseif ($payload.action -eq 'decrypt') {
    $bytes = [Convert]::FromBase64String([string]$payload.value)
    $plain = [Security.Cryptography.ProtectedData]::Unprotect($bytes, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
    [Text.Encoding]::UTF8.GetString($plain)
}
else { throw 'Perintah DPAPI tidak dikenal.' }
`;

function runDpapi(action, value) {
  return new Promise((resolve, reject) => {
    const child = spawn("powershell.exe", [
      "-NoLogo", "-NoProfile", "-NonInteractive", "-Command", POWERSHELL_SCRIPT
    ], { windowsHide: true });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", chunk => { stdout += chunk; });
    child.stderr.on("data", chunk => { stderr += chunk; });
    child.on("error", reject);
    child.on("close", code => {
      if (code !== 0) return reject(new Error(stderr.trim() || "Proses DPAPI gagal."));
      resolve(stdout.trim());
    });
    child.stdin.end(JSON.stringify({ action, value }));
  });
}

async function readConfig() {
  try {
    const content = await readFile(CONFIG_FILE, "utf8");
    const config = JSON.parse(content);
    if (!config || typeof config !== "object" || Array.isArray(config)) {
      throw new Error("Format konfigurasi ANIMACUAN tidak valid.");
    }
    return config;
  } catch (error) {
    if (error.code === "ENOENT") {
      return { version: 2, encryption: "Windows DPAPI CurrentUser" };
    }
    throw error;
  }
}

async function writeConfig(config) {
  await mkdir(APP_DIR, { recursive: true });
  const updatedConfig = {
    ...config,
    version: 2,
    encryption: "Windows DPAPI CurrentUser"
  };
  const tempFile = path.join(
    APP_DIR,
    `.config-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.tmp`
  );

  try {
    await writeFile(tempFile, JSON.stringify(updatedConfig, null, 2), {
      encoding: "utf8",
      flag: "wx"
    });
    try {
      // Replace atomically: never truncate the existing config before the new
      // complete file is ready on disk.
      await rename(tempFile, CONFIG_FILE);
    } catch (error) {
      if (["EPERM", "EACCES", "EEXIST"].includes(error.code)) {
        const detail = new Error(
          `Tidak dapat mengganti config.json (${error.code}). File lama dipertahankan. Periksa atribut Read-only dan izin folder: ${APP_DIR}`
        );
        detail.code = error.code;
        detail.cause = error;
        throw detail;
      }
      throw error;
    }
  } finally {
    try {
      await unlink(tempFile);
    } catch (error) {
      if (error.code !== "ENOENT") {
        console.warn("[ANIMACUAN] Gagal membersihkan file sementara:", error.message);
      }
    }
  }
  return true;
}

async function saveProtectedKey(field, apiKey) {
  if (typeof apiKey !== "string" || !apiKey.trim()) {
    throw new Error("API Key tidak boleh kosong.");
  }
  const encrypted = await runDpapi("encrypt", apiKey.trim());
  return withConfigMutationLock(async () => {
    const config = await readConfig();
    config[field] = encrypted;
    return writeConfig(config);
  });
}

async function getProtectedKey(field, legacyField = null) {
  const config = await readConfig();
  let encrypted = config[field];
  if (!encrypted && legacyField && config[legacyField]) encrypted = config[legacyField];
  if (!encrypted) return null;
  return runDpapi("decrypt", encrypted);
}

async function deleteProtectedKey(field, legacyField = null) {
  return withConfigMutationLock(async () => {
    const config = await readConfig();
    delete config[field];
    if (legacyField) delete config[legacyField];
    // Do not unlink config.json: multi-account Gemini credentials may live here.
    return writeConfig(config);
  });
}

// GEMINI API KEY
export async function saveApiKey(apiKey) {
  return saveProtectedKey("geminiApiKeyProtected", apiKey);
}
export async function getApiKey() {
  return getProtectedKey("geminiApiKeyProtected", "apiKeyProtected");
}
export async function deleteApiKey() {
  return deleteProtectedKey("geminiApiKeyProtected", "apiKeyProtected");
}
export async function saveGeminiApiKey(apiKey) { return saveApiKey(apiKey); }
export async function getGeminiApiKey() { return getApiKey(); }
export async function deleteGeminiApiKey() { return deleteApiKey(); }

// OPENAI API KEY
export async function saveOpenAIApiKey(apiKey) {
  return saveProtectedKey("openaiApiKeyProtected", apiKey);
}
export async function getOpenAIApiKey() { return getProtectedKey("openaiApiKeyProtected"); }
export async function deleteOpenAIApiKey() {
  return deleteProtectedKey("openaiApiKeyProtected");
}

// SOUNDZA API KEY — WINDOWS DPAPI
export async function saveSoundzaApiKey(apiKey) {
  return saveProtectedKey("soundzaApiKeyProtected", apiKey);
}
export async function getSoundzaApiKey() {
  return getProtectedKey("soundzaApiKeyProtected");
}
export async function deleteSoundzaApiKey() {
  return deleteProtectedKey("soundzaApiKeyProtected");
}

// PROVIDER STATUS
export async function getApiKeyStatus() {
  const [geminiApiKey, openaiApiKey] = await Promise.all([
    getGeminiApiKey(), getOpenAIApiKey()
  ]);
  return { gemini: Boolean(geminiApiKey), openai: Boolean(openaiApiKey) };
}

// MULTI GEMINI ACCOUNTS — DPAPI ENCRYPTED
function normalizeAccountName(value) {
  const name = String(value || "").trim().slice(0, 80);
  if (!name) throw new Error("Nama akun Gemini wajib diisi.");
  return name;
}

async function readGeminiAccountsConfig() {
  const config = await readConfig();
  if (!Array.isArray(config.geminiAccounts)) config.geminiAccounts = [];
  if (!config.geminiAccounts.length) {
    const legacy = config.geminiApiKeyProtected || config.apiKeyProtected;
    if (legacy) {
      await withConfigMutationLock(async () => {
        const latest = await readConfig();
        if (!Array.isArray(latest.geminiAccounts)) latest.geminiAccounts = [];
        if (!latest.geminiAccounts.length) {
          latest.geminiAccounts.push({
            id: "legacy",
            name: "Akun Gemini lama",
            encryptedApiKey: legacy,
            createdAt: new Date().toISOString()
          });
          latest.activeGeminiTextAccountId = "legacy";
          latest.activeGeminiTtsAccountId = "legacy";
          await writeConfig(latest);
        }
      });
      return readConfig();
    }
  }
  return config;
}

export async function listGeminiAccounts() {
  const config = await readGeminiAccountsConfig();
  return {
    accounts: config.geminiAccounts.map(({ id, name, createdAt }) => ({ id, name, createdAt })),
    activeTextAccountId: config.activeGeminiTextAccountId || null,
    activeTtsAccountId: config.activeGeminiTtsAccountId || null
  };
}

export async function saveGeminiAccount({ name, apiKey }) {
  if (typeof apiKey !== "string" || !apiKey.trim()) {
    throw new Error("API Key Gemini tidak boleh kosong.");
  }
  const normalizedName = normalizeAccountName(name);
  const encryptedApiKey = await runDpapi("encrypt", apiKey.trim());
  return withConfigMutationLock(async () => {
    const config = await readConfig();
    config.geminiAccounts = Array.isArray(config.geminiAccounts) ? config.geminiAccounts : [];
    const id = `gemini_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    config.geminiAccounts.push({
      id, name: normalizedName, encryptedApiKey, createdAt: new Date().toISOString()
    });
    if (!config.activeGeminiTextAccountId) config.activeGeminiTextAccountId = id;
    if (!config.activeGeminiTtsAccountId) config.activeGeminiTtsAccountId = id;
    await writeConfig(config);
    return { id, name: normalizedName };
  });
}

export async function setActiveGeminiAccount(purpose, accountId) {
  if (!["text", "tts"].includes(purpose)) {
    throw new Error("Jenis penggunaan akun tidak valid.");
  }
  return withConfigMutationLock(async () => {
    const config = await readConfig();
    if (!Array.isArray(config.geminiAccounts) ||
        !config.geminiAccounts.some(account => account.id === accountId)) {
      throw new Error("Akun Gemini tidak ditemukan.");
    }
    if (purpose === "text") config.activeGeminiTextAccountId = accountId;
    else config.activeGeminiTtsAccountId = accountId;
    await writeConfig(config);
    return {
      accounts: config.geminiAccounts.map(({ id, name, createdAt }) => ({ id, name, createdAt })),
      activeTextAccountId: config.activeGeminiTextAccountId || null,
      activeTtsAccountId: config.activeGeminiTtsAccountId || null
    };
  });
}

export async function getGeminiApiKeyFor(purpose = "text") {
  const config = await readGeminiAccountsConfig();
  const activeId = purpose === "tts"
    ? config.activeGeminiTtsAccountId
    : config.activeGeminiTextAccountId;
  const account = config.geminiAccounts.find(item => item.id === activeId);
  if (account?.encryptedApiKey) return runDpapi("decrypt", account.encryptedApiKey);
  return getApiKey();
}

export async function deleteGeminiAccount(accountId) {
  return withConfigMutationLock(async () => {
    const config = await readConfig();
    if (!Array.isArray(config.geminiAccounts)) config.geminiAccounts = [];
    const index = config.geminiAccounts.findIndex(item => item.id === accountId);
    if (index < 0) throw new Error("Akun Gemini tidak ditemukan.");
    config.geminiAccounts.splice(index, 1);
    const fallbackId = config.geminiAccounts[0]?.id || null;
    if (config.activeGeminiTextAccountId === accountId) config.activeGeminiTextAccountId = fallbackId;
    if (config.activeGeminiTtsAccountId === accountId) config.activeGeminiTtsAccountId = fallbackId;
    if (!config.geminiAccounts.length) {
      config.activeGeminiTextAccountId = null;
      config.activeGeminiTtsAccountId = null;
      delete config.geminiApiKeyProtected;
      delete config.apiKeyProtected;
    }
    await writeConfig(config);
    return {
      accounts: config.geminiAccounts.map(({ id, name, createdAt }) => ({ id, name, createdAt })),
      activeTextAccountId: config.activeGeminiTextAccountId || null,
      activeTtsAccountId: config.activeGeminiTtsAccountId || null
    };
  });
}
