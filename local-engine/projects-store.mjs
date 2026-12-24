import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

const ENGINE_DIR = path.dirname(fileURLToPath(import.meta.url));
export const PROJECTS_DIR = path.resolve(ENGINE_DIR, '..', 'projects');

const MAX_SNAPSHOT_CHARS = 18_000_000;
const MAX_ASSET_BYTES = 30 * 1024 * 1024;

function safeProjectId(value) {
  const id = String(value || '');
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) {
    throw new Error('ID project tidak valid.');
  }
  return id;
}

function safeAssetName(value) {
  const name = String(value || '');
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,159}$/.test(name) || name.includes('..')) {
    throw new Error('Nama asset project tidak valid.');
  }
  return name;
}

function cleanVideoType(value) {
  const type = String(value || '').trim();
  // Project baru boleh belum memilih mode produksi. Metadata akan
  // diperbarui saat pengguna memilih Video Narasi atau Video Animasi.
  if (!type || type === 'Belum dipilih') return 'Belum dipilih';
  if (!['Video Narasi', 'Video Animasi'].includes(type)) {
    throw new Error('Jenis video harus Video Narasi atau Video Animasi.');
  }
  return type;
}

function projectDir(id) {
  return path.join(PROJECTS_DIR, safeProjectId(id));
}

function projectFile(id) {
  return path.join(projectDir(id), 'project.json');
}

async function ensureProjectsDir() {
  await fs.mkdir(PROJECTS_DIR, { recursive: true });
}

async function readProjectFile(id) {
  const file = projectFile(id);
  let raw;
  try {
    raw = await fs.readFile(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('Project tidak ditemukan.');
    throw error;
  }
  const project = JSON.parse(raw);
  if (!project || project.id !== id || typeof project !== 'object') {
    throw new Error('File project rusak atau tidak valid.');
  }
  return project;
}

async function writeProjectFile(project) {
  const dir = projectDir(project.id);
  await fs.mkdir(dir, { recursive: true });
  const target = projectFile(project.id);
  const temporary = target + '.tmp';
  await fs.writeFile(temporary, JSON.stringify(project, null, 2), 'utf8');
  await fs.rename(temporary, target);
}

function publicMetadata(project) {
  return {
    id: project.id,
    title: project.title,
    videoType: project.videoType,
    status: project.status,
    currentStage: project.currentStage || 'aiProviderSection',
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
    lastOpenedAt: project.lastOpenedAt || project.updatedAt
  };
}

export async function listProjects() {
  await ensureProjectsDir();
  const entries = await fs.readdir(PROJECTS_DIR, { withFileTypes: true });
  const projects = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !/^[A-Za-z0-9_-]{1,80}$/.test(entry.name)) continue;
    try {
      const project = await readProjectFile(entry.name);
      projects.push(publicMetadata(project));
    } catch (error) {
      if (error.message !== 'Project tidak ditemukan.') {
        console.warn('[ANIMACUAN PROJECT] Lewati folder project yang tidak valid:', entry.name, error.message);
      }
    }
  }
  projects.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  return projects;
}

export async function createProject(input = {}) {
  await ensureProjectsDir();
  const title = String(input.title || '').trim().slice(0, 180);
  if (!title) throw new Error('Judul project wajib diisi.');
  const videoType = cleanVideoType(input.videoType);
  const now = new Date().toISOString();
  const id = randomUUID().replace(/-/g, '');
  const project = {
    id,
    title,
    videoType,
    status: 'in_progress',
    currentStage: 'aiProviderSection',
    createdAt: now,
    updatedAt: now,
    lastOpenedAt: now,
    snapshot: {}
  };
  await writeProjectFile(project);
  return { saved: true, project: publicMetadata(project), snapshot: project.snapshot };
}

export async function getProject(idValue) {
  const id = safeProjectId(idValue);
  const project = await readProjectFile(id);
  project.lastOpenedAt = new Date().toISOString();
  await writeProjectFile(project);
  return { project: publicMetadata(project), snapshot: project.snapshot || {} };
}

export async function saveProject(idValue, input = {}) {
  const id = safeProjectId(idValue);
  const project = await readProjectFile(id);
  const incoming = input.project && typeof input.project === 'object' ? input.project : input;
  if (incoming.title !== undefined) {
    const title = String(incoming.title || '').trim().slice(0, 180);
    if (!title) throw new Error('Judul project tidak boleh kosong.');
    project.title = title;
  }
  if (incoming.videoType !== undefined) project.videoType = cleanVideoType(incoming.videoType);
  if (incoming.status !== undefined) {
    if (!['in_progress', 'completed'].includes(incoming.status)) {
      throw new Error('Status project tidak valid.');
    }
    project.status = incoming.status;
  }
  if (incoming.currentStage !== undefined) {
    project.currentStage = String(incoming.currentStage || 'aiProviderSection').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 80) || 'aiProviderSection';
  }
  if (incoming.snapshot !== undefined) {
    const serialized = JSON.stringify(incoming.snapshot);
    if (serialized.length > MAX_SNAPSHOT_CHARS) throw new Error('Data project terlalu besar untuk satu snapshot.');
    project.snapshot = JSON.parse(serialized);
  }
  project.updatedAt = new Date().toISOString();
  project.lastOpenedAt = project.lastOpenedAt || project.updatedAt;
  await writeProjectFile(project);
  return { saved: true, project: publicMetadata(project) };
}

export async function deleteProject(idValue) {
  const id = safeProjectId(idValue);
  await fs.rm(projectDir(id), { recursive: true, force: true });
  return { deleted: true, id };
}

function assetPath(id, name) {
  return path.join(projectDir(id), 'assets', safeAssetName(name));
}

async function assertProjectExists(id) {
  await readProjectFile(id);
}

export async function saveProjectAsset(idValue, nameValue, input = {}) {
  const id = safeProjectId(idValue);
  const name = safeAssetName(nameValue);
  await assertProjectExists(id);
  const dataUrl = String(input.dataUrl || '');
  const match = dataUrl.match(/^data:([A-Za-z0-9.+/-]+);base64,([A-Za-z0-9+/=\r\n]+)$/);
  if (!match) throw new Error('Format data asset project tidak valid.');
  const mimeType = match[1].toLowerCase();
  const buffer = Buffer.from(match[2].replace(/\s/g, ''), 'base64');
  if (!buffer.length || buffer.length > MAX_ASSET_BYTES) {
    throw new Error('Ukuran asset project kosong atau melebihi batas 30 MB.');
  }
  const file = assetPath(id, name);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, buffer);
  const metadataFile = path.join(projectDir(id), 'assets.json');
  let metadata = {};
  try { metadata = JSON.parse(await fs.readFile(metadataFile, 'utf8')); } catch {}
  metadata[name] = { mimeType, size: buffer.length, updatedAt: new Date().toISOString() };
  await fs.writeFile(metadataFile, JSON.stringify(metadata, null, 2), 'utf8');
  return { saved: true, name, mimeType, size: buffer.length };
}

export async function getProjectAsset(idValue, nameValue) {
  const id = safeProjectId(idValue);
  const name = safeAssetName(nameValue);
  await assertProjectExists(id);
  const file = assetPath(id, name);
  let buffer;
  try { buffer = await fs.readFile(file); }
  catch (error) {
    if (error.code === 'ENOENT') throw new Error('Asset project tidak ditemukan.');
    throw error;
  }
  let metadata = {};
  try { metadata = JSON.parse(await fs.readFile(path.join(projectDir(id), 'assets.json'), 'utf8')); } catch {}
  const mimeType = metadata[name]?.mimeType || 'application/octet-stream';
  return { name, dataUrl: `data:${mimeType};base64,${buffer.toString('base64')}` };
}

export async function deleteProjectAsset(idValue, nameValue) {
  const id = safeProjectId(idValue);
  const name = safeAssetName(nameValue);
  await assertProjectExists(id);
  await fs.rm(assetPath(id, name), { force: true });
  const metadataFile = path.join(projectDir(id), 'assets.json');
  try {
    const metadata = JSON.parse(await fs.readFile(metadataFile, 'utf8'));
    delete metadata[name];
    await fs.writeFile(metadataFile, JSON.stringify(metadata, null, 2), 'utf8');
  } catch {}
  return { deleted: true, name };
}
