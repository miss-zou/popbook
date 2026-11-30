import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { toSpokenText } from './src/core/spokenText';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const TTS_CACHE_DIR = path.resolve(__dirname, '.tts_cache');
const DOTENV_PATH = path.resolve(__dirname, '.env');
const SEED_TTS_2_ENDPOINT = 'https://openspeech.bytedance.com/api/v3/tts/unidirectional';

function readDotenvMap(): Record<string, string> {
  const out: Record<string, string> = {};
  try {
    if (!fs.existsSync(DOTENV_PATH)) return out;
    const raw = fs.readFileSync(DOTENV_PATH, 'utf8');
    for (const rawLine of raw.split(/\r?\n/)) {
      let line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      if (line.startsWith('export ')) line = line.slice(7).trim();
      const eqIdx = line.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = line.slice(0, eqIdx).trim();
      let val = line.slice(eqIdx + 1).trim();
      const quoted = val.match(/^(['"])(.*?)\1(?:\s+#.*)?$/);
      if (quoted) {
        val = quoted[2];
      } else if (val.includes(' #')) {
        val = val.split(' #', 1)[0].trim();
      }
      if (key) out[key] = val;
    }
  } catch {
    // Ignore .env read errors
  }
  return out;
}

function getDoubaoTtsConfig(): { apiKey: string; resourceId: string } {
  const envMap = readDotenvMap();
  const apiKey = (process.env.DOUBAO_TTS_API_KEY || envMap.DOUBAO_TTS_API_KEY || '').trim();
  const resourceId =
    (process.env.DOUBAO_TTS_RESOURCE_ID || envMap.DOUBAO_TTS_RESOURCE_ID || 'seed-tts-2.0').trim() ||
    'seed-tts-2.0';
  return { apiKey, resourceId };
}

interface VoiceSpec {
  key: 'xiaohe' | 'xiaoxiao' | 'yunxi';
  speaker: string;
  contextTexts: string[];
  neural: string;
}

const VOICE_MAP: Record<string, VoiceSpec> = {
  xiaohe: {
    key: 'xiaohe',
    speaker: 'zh_female_xiaohe_uranus_bigtts',
    contextTexts: [
      '请用温柔甜美、充满耐心和微笑鼓励的邻家大姐姐语气，像坐在小朋友身边讲绘本一样亲切自然、富有温度地讲解。',
    ],
    neural: 'zh-CN-XiaoyiNeural',
  },
  xiaoyi: {
    key: 'xiaohe',
    speaker: 'zh_female_xiaohe_uranus_bigtts',
    contextTexts: [
      '请用温柔甜美、充满耐心和微笑鼓励的邻家大姐姐语气，像坐在小朋友身边讲绘本一样亲切自然、富有温度地讲解。',
    ],
    neural: 'zh-CN-XiaoyiNeural',
  },
  'zh-cn-xiaoyineural': {
    key: 'xiaohe',
    speaker: 'zh_female_xiaohe_uranus_bigtts',
    contextTexts: [
      '请用温柔甜美、充满耐心和微笑鼓励的邻家大姐姐语气，像坐在小朋友身边讲绘本一样亲切自然、富有温度地讲解。',
    ],
    neural: 'zh-CN-XiaoyiNeural',
  },
  zh_female_xiaohe_uranus_bigtts: {
    key: 'xiaohe',
    speaker: 'zh_female_xiaohe_uranus_bigtts',
    contextTexts: [
      '请用温柔甜美、充满耐心和微笑鼓励的邻家大姐姐语气，像坐在小朋友身边讲绘本一样亲切自然、富有温度地讲解。',
    ],
    neural: 'zh-CN-XiaoyiNeural',
  },
  xiaoxiao: {
    key: 'xiaoxiao',
    speaker: 'zh_female_vv_uranus_bigtts',
    contextTexts: [
      '请用生动灵动、抑扬顿挫、富有情绪感染力和亲和力的年轻女老师语气，引导小朋友一步步发现数学奥秘。',
    ],
    neural: 'zh-CN-XiaoxiaoNeural',
  },
  vivi: {
    key: 'xiaoxiao',
    speaker: 'zh_female_vv_uranus_bigtts',
    contextTexts: [
      '请用生动灵动、抑扬顿挫、富有情绪感染力和亲和力的年轻女老师语气，引导小朋友一步步发现数学奥秘。',
    ],
    neural: 'zh-CN-XiaoxiaoNeural',
  },
  'zh-cn-xiaoxiaoneural': {
    key: 'xiaoxiao',
    speaker: 'zh_female_vv_uranus_bigtts',
    contextTexts: [
      '请用生动灵动、抑扬顿挫、富有情绪感染力和亲和力的年轻女老师语气，引导小朋友一步步发现数学奥秘。',
    ],
    neural: 'zh-CN-XiaoxiaoNeural',
  },
  zh_female_vv_uranus_bigtts: {
    key: 'xiaoxiao',
    speaker: 'zh_female_vv_uranus_bigtts',
    contextTexts: [
      '请用生动灵动、抑扬顿挫、富有情绪感染力和亲和力的年轻女老师语气，引导小朋友一步步发现数学奥秘。',
    ],
    neural: 'zh-CN-XiaoxiaoNeural',
  },
  yunxi: {
    key: 'yunxi',
    speaker: 'zh_male_ruyayichen_uranus_bigtts',
    contextTexts: ['请用温润儒雅、沉稳耐心、循循善诱的阳光男老师语气，温和清晰地给小朋友讲解。'],
    neural: 'zh-CN-YunxiNeural',
  },
  yichen: {
    key: 'yunxi',
    speaker: 'zh_male_ruyayichen_uranus_bigtts',
    contextTexts: ['请用温润儒雅、沉稳耐心、循循善诱的阳光男老师语气，温和清晰地给小朋友讲解。'],
    neural: 'zh-CN-YunxiNeural',
  },
  'zh-cn-yunxineural': {
    key: 'yunxi',
    speaker: 'zh_male_ruyayichen_uranus_bigtts',
    contextTexts: ['请用温润儒雅、沉稳耐心、循循善诱的阳光男老师语气，温和清晰地给小朋友讲解。'],
    neural: 'zh-CN-YunxiNeural',
  },
  zh_male_ruyayichen_uranus_bigtts: {
    key: 'yunxi',
    speaker: 'zh_male_ruyayichen_uranus_bigtts',
    contextTexts: ['请用温润儒雅、沉稳耐心、循循善诱的阳光男老师语气，温和清晰地给小朋友讲解。'],
    neural: 'zh-CN-YunxiNeural',
  },
};

function resolveVoice(rawVoice: string | null): VoiceSpec {
  const key = (rawVoice || 'xiaohe').trim().toLowerCase();
  return VOICE_MAP[key] ?? VOICE_MAP.xiaohe;
}

function normalizeRateParam(rawRate: string | null): { normRate: string; speechRateInt: number } {
  const s = (rawRate || '').trim();
  if (!s) {
    return { normRate: '+0%', speechRateInt: -4 };
  }
  const pctMatch = s.match(/^([+-]?\d{1,3})%$/);
  if (pctMatch) {
    const pct = Math.max(-50, Math.min(100, Number(pctMatch[1])));
    return {
      normRate: pct >= 0 ? `+${pct}%` : `${pct}%`,
      speechRateInt: Math.max(-50, Math.min(100, -4 + pct)),
    };
  }
  const num = Number(s);
  if (Number.isFinite(num) && num >= 0.5 && num <= 2.0) {
    const pct = Math.max(-50, Math.min(100, Math.round((num - 1) * 100)));
    return {
      normRate: pct >= 0 ? `+${pct}%` : `${pct}%`,
      speechRateInt: Math.max(-50, Math.min(100, -4 + pct)),
    };
  }
  return { normRate: '+0%', speechRateInt: -4 };
}

function resolvePythonBin(): string {
  if (fs.existsSync('/usr/bin/python3')) {
    return '/usr/bin/python3';
  }
  return 'python3';
}

const inflightMap = new Map<string, Promise<string>>();

async function getValidCacheStat(filePath: string): Promise<fs.Stats | null> {
  try {
    const stat = await fs.promises.stat(filePath);
    if (stat.isFile() && stat.size > 200) {
      return stat;
    }
  } catch {
    // Cache miss
  }
  return null;
}

function computeSeedCacheHash(
  speakerId: string,
  normalizedSpokenText: string,
  normRate: string
): string {
  return crypto
    .createHash('sha256')
    .update(`seed-tts-2.0|${speakerId}|${normalizedSpokenText}|${normRate}`, 'utf8')
    .digest('hex');
}

function computeEdgeCacheHash(
  voiceKey: VoiceSpec['key'],
  normalizedSpokenText: string,
  normRate: string
): string {
  return crypto
    .createHash('sha256')
    .update(`edge_tts_v2|${voiceKey}|${normalizedSpokenText}|${normRate}`, 'utf8')
    .digest('hex');
}

function synthesizeSeedTts2(
  voiceSpec: VoiceSpec,
  normalizedSpokenText: string,
  speechRateInt: number,
  apiKey: string,
  resourceId: string,
  hash: string,
  cacheFile: string
): Promise<string> {
  const existing = inflightMap.get(hash);
  if (existing) {
    return existing;
  }

  const job = (async () => {
    const already = await getValidCacheStat(cacheFile);
    if (already) {
      return cacheFile;
    }

    await fs.promises.mkdir(TTS_CACHE_DIR, { recursive: true });
    const uniqueSuffix = `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
    const tmpFile = path.join(TTS_CACHE_DIR, `${hash}.${uniqueSuffix}.tmp.mp3`);

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 14000);

    try {
      const additionsStr = JSON.stringify({
        disable_markdown_filter: true,
        context_texts: voiceSpec.contextTexts,
      });
      const resp = await fetch(SEED_TTS_2_ENDPOINT, {
        method: 'POST',
        headers: {
          'X-Api-Key': apiKey,
          'X-Api-Resource-Id': resourceId,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          user: { uid: 'popbook_tutor' },
          req_params: {
            text: normalizedSpokenText,
            speaker: voiceSpec.speaker,
            audio_params: {
              format: 'mp3',
              sample_rate: 24000,
              speech_rate: speechRateInt,
            },
            additions: additionsStr,
          },
        }),
        signal: controller.signal,
      });

      if (!resp.ok) {
        const errBody = await resp.text().catch(() => '');
        throw new Error(`Seed-TTS 2.0 HTTP ${resp.status}: ${errBody.slice(0, 180)}`);
      }

      const rawText = await resp.text();
      const chunks: Buffer[] = [];
      for (const rawLine of rawText.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        const obj = JSON.parse(line) as { code?: number; data?: string; message?: string };
        if (obj.code !== undefined && obj.code !== 0 && obj.code !== 20000000) {
          throw new Error(`Seed-TTS 2.0 stream error ${obj.code}: ${obj.message || ''}`);
        }
        if (obj.data) {
          chunks.push(Buffer.from(obj.data, 'base64'));
        }
      }

      const mp3Buf = Buffer.concat(chunks);
      if (mp3Buf.length <= 200) {
        throw new Error(`Seed-TTS 2.0 returned insufficient MP3 bytes (${mp3Buf.length}B)`);
      }

      await fs.promises.writeFile(tmpFile, mp3Buf);
      await fs.promises.rename(tmpFile, cacheFile);
      return cacheFile;
    } catch (err) {
      await fs.promises.unlink(tmpFile).catch(() => undefined);
      throw err;
    } finally {
      clearTimeout(timeoutId);
    }
  })().finally(() => {
    inflightMap.delete(hash);
  });

  inflightMap.set(hash, job);
  return job;
}

function synthesizeEdgeTts(
  voiceSpec: VoiceSpec,
  normalizedSpokenText: string,
  normRate: string,
  hash: string,
  cacheFile: string
): Promise<string> {
  const existing = inflightMap.get(hash);
  if (existing) {
    return existing;
  }

  const job = (async () => {
    const already = await getValidCacheStat(cacheFile);
    if (already) {
      return cacheFile;
    }

    await fs.promises.mkdir(TTS_CACHE_DIR, { recursive: true });
    const uniqueSuffix = `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
    const tmpFile = path.join(TTS_CACHE_DIR, `${hash}.${uniqueSuffix}.tmp.mp3`);
    const pythonBin = resolvePythonBin();

    try {
      await new Promise<void>((resolve, reject) => {
        execFile(
          pythonBin,
          [
            '-m',
            'edge_tts',
            '--voice',
            voiceSpec.neural,
            `--rate=${normRate}`,
            '--text',
            normalizedSpokenText,
            '--write-media',
            tmpFile,
          ],
          { timeout: 15000 },
          (err) => {
            if (err) {
              reject(err);
            } else {
              resolve();
            }
          }
        );
      });

      const tmpStat = await getValidCacheStat(tmpFile);
      if (!tmpStat) {
        throw new Error('Synthesized TTS file is empty or missing');
      }

      await fs.promises.rename(tmpFile, cacheFile);
      return cacheFile;
    } catch (err) {
      await fs.promises.unlink(tmpFile).catch(() => undefined);
      throw err;
    }
  })().finally(() => {
    inflightMap.delete(hash);
  });

  inflightMap.set(hash, job);
  return job;
}

const DEFAULT_WARMUP_LINES = [
  '这张 2 行 4 列的方格纸，折线（红虚线）在第 2｜3 列之间。把右半边沿折线折到左半边，看涂色格能不能完全重合。',
  '找规律：折过去时，每一格到折线的距离不变。第 3 列离折线 1 格→落到第 2 列；第 4 列离折线 2 格→落到第 1 列。',
  '盯住第 1 行第 4 列这一格：它离折线 2 格，折过去会落在第 1 行第 1 列。',
  '原图里的格子、涂色和折线已在纸面上复现。先猜一猜：折过去两侧涂色能完全重合吗？',
];

let warmupTriggered = false;

function scheduleDefaultWarmup(): void {
  if (warmupTriggered) return;
  warmupTriggered = true;

  setTimeout(async () => {
    const voiceSpec = VOICE_MAP.xiaohe;
    const { apiKey, resourceId } = getDoubaoTtsConfig();
    for (const raw of DEFAULT_WARMUP_LINES) {
      const normalized = toSpokenText(raw);
      if (!normalized) continue;
      if (apiKey) {
        const seedHash = computeSeedCacheHash(voiceSpec.speaker, normalized, '+0%');
        const seedFile = path.join(TTS_CACHE_DIR, `${seedHash}.mp3`);
        const hit = await getValidCacheStat(seedFile);
        if (!hit) {
          await synthesizeSeedTts2(voiceSpec, normalized, -4, apiKey, resourceId, seedHash, seedFile).catch(
            () => undefined
          );
        }
      } else {
        const edgeHash = computeEdgeCacheHash(voiceSpec.key, normalized, '+0%');
        const edgeFile = path.join(TTS_CACHE_DIR, `${edgeHash}.mp3`);
        const hit = await getValidCacheStat(edgeFile);
        if (!hit) {
          await synthesizeEdgeTts(voiceSpec, normalized, '+0%', edgeHash, edgeFile).catch(() => undefined);
        }
      }
    }
  }, 400);
}

function sendCachedMp3Response(
  req: IncomingMessage,
  res: ServerResponse,
  cacheFile: string,
  size: number,
  cacheHeader: 'HIT' | 'MISS',
  provider: 'volc_seed_tts_2' | 'edge_tts',
  voiceHeader: string
): void {
  res.writeHead(200, {
    'Content-Type': 'audio/mpeg',
    'Content-Length': String(size),
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'public, max-age=86400',
    'X-TTS-Cache': cacheHeader,
    'X-TTS-Provider': provider,
    'X-TTS-Voice': voiceHeader,
    'Access-Control-Expose-Headers':
      'Content-Type, Content-Length, Cache-Control, Accept-Ranges, X-TTS-Cache, X-TTS-Provider, X-TTS-Voice',
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  fs.createReadStream(cacheFile).pipe(res);
}

function createTtsMiddleware() {
  return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    if (!req.url || !req.url.startsWith('/api/tts')) {
      next();
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Method Not Allowed' }));
      return;
    }

    try {
      const parsed = new URL(req.url, 'http://127.0.0.1:5173');
      if (parsed.pathname !== '/api/tts') {
        next();
        return;
      }

      const rawText = (parsed.searchParams.get('text') || '').trim();
      const voiceSpec = resolveVoice(parsed.searchParams.get('voice'));
      const { normRate, speechRateInt } = normalizeRateParam(
        parsed.searchParams.get('rate') || parsed.searchParams.get('speed')
      );
      const normalizedSpokenText = toSpokenText(rawText).slice(0, 600);

      if (!normalizedSpokenText) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Missing or empty text parameter' }));
        return;
      }

      const { apiKey, resourceId } = getDoubaoTtsConfig();
      if (apiKey) {
        const seedHash = computeSeedCacheHash(voiceSpec.speaker, normalizedSpokenText, normRate);
        const seedCacheFile = path.join(TTS_CACHE_DIR, `${seedHash}.mp3`);
        const seedHitStat = await getValidCacheStat(seedCacheFile);
        if (seedHitStat) {
          sendCachedMp3Response(
            req,
            res,
            seedCacheFile,
            seedHitStat.size,
            'HIT',
            'volc_seed_tts_2',
            voiceSpec.speaker
          );
          return;
        }

        try {
          await synthesizeSeedTts2(
            voiceSpec,
            normalizedSpokenText,
            speechRateInt,
            apiKey,
            resourceId,
            seedHash,
            seedCacheFile
          );
          const seedMissStat = await getValidCacheStat(seedCacheFile);
          if (seedMissStat) {
            sendCachedMp3Response(
              req,
              res,
              seedCacheFile,
              seedMissStat.size,
              'MISS',
              'volc_seed_tts_2',
              voiceSpec.speaker
            );
            return;
          }
        } catch {
          // Fall through seamlessly to Edge-TTS fallback below
        }
      }

      const edgeHash = computeEdgeCacheHash(voiceSpec.key, normalizedSpokenText, normRate);
      const edgeCacheFile = path.join(TTS_CACHE_DIR, `${edgeHash}.mp3`);

      const hitStat = await getValidCacheStat(edgeCacheFile);
      if (hitStat) {
        sendCachedMp3Response(req, res, edgeCacheFile, hitStat.size, 'HIT', 'edge_tts', voiceSpec.neural);
        return;
      }

      await synthesizeEdgeTts(voiceSpec, normalizedSpokenText, normRate, edgeHash, edgeCacheFile);
      const missStat = await getValidCacheStat(edgeCacheFile);
      if (!missStat) {
        throw new Error('TTS cache file unavailable after synthesis');
      }

      sendCachedMp3Response(req, res, edgeCacheFile, missStat.size, 'MISS', 'edge_tts', voiceSpec.neural);
    } catch (err) {
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(
          JSON.stringify({
            error: 'Neural TTS synthesis unavailable',
            detail: err instanceof Error ? err.message : String(err),
          })
        );
      } else {
        res.end();
      }
    }
  };
}

function popbookNeuralTtsPlugin(): Plugin {
  return {
    name: 'popbook-neural-tts',
    configureServer(server) {
      fs.mkdirSync(TTS_CACHE_DIR, { recursive: true });
      server.middlewares.use(createTtsMiddleware());
      scheduleDefaultWarmup();
    },
    configurePreviewServer(server) {
      fs.mkdirSync(TTS_CACHE_DIR, { recursive: true });
      server.middlewares.use(createTtsMiddleware());
    },
  };
}

export default defineConfig({
  plugins: [react(), popbookNeuralTtsPlugin()],
  server: {
    port: 5173,
    host: true,
    proxy: {
      '/api/v1': {
        target: 'http://127.0.0.1:8090',
        changeOrigin: true,
      },
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          const normalized = id.replace(/\\/g, '/');
          if (normalized.includes('vite/preload-helper')) {
            return 'react-vendor';
          }
          if (normalized.includes('/node_modules/')) {
            if (/\/node_modules\/(react|react-dom|scheduler)\//.test(normalized)) {
              return 'react-vendor';
            }
            if (/\/node_modules\/three\//.test(normalized)) {
              return 'three-core';
            }
            if (
              /\/node_modules\/(@react-three|troika|suspend-react|maath|zustand)\//.test(
                normalized
              )
            ) {
              return 'r3f-vendor';
            }
            if (/\/node_modules\/lucide-react\//.test(normalized)) {
              return 'lucide-icons';
            }
          }
          if (/\/src\/data\/bsdb_/.test(normalized)) {
            return 'catalog-data';
          }
          if (
            /\/src\/core\/(solvers|cubeRollSolver|numberAlgebraSolvers|logicMotionExtSolvers|geometrySolidExtSolvers|dataUniversalSolvers|curriculumCompleteSolvers|solutionScript|narrator)\.ts$/.test(
              normalized
            )
          ) {
            return 'math-solvers';
          }
          if (
            /\/src\/(core\/apiClient|data\/fullBookCatalogLoader)\.ts$/.test(normalized)
          ) {
            return 'api-gateway';
          }
          return undefined;
        },
      },
    },
  },
});
