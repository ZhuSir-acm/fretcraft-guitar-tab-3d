import 'dotenv/config';
import express from 'express';
import path from 'path';
import fs from 'fs';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const PORT = Number(process.env.PORT || 3000);

function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '35mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/transcribe-tab', async (req, res) => {
    try {
      const { audioBase64, mimeType, fileName, tuning, capo, dspHints } = req.body ?? {};

      if (!audioBase64 || typeof audioBase64 !== 'string') {
        return res.status(400).json({
          error: '缺少有效的音频或视频数据，请重新上传文件。',
        });
      }

      const ai = getGeminiClient();
      if (!ai) {
        return res.status(400).json({
          error:
            '未检测到 GEMINI_API_KEY。请在 Settings > Secrets 中配置密钥，或使用“本地声学快速扒谱”功能。',
          code: 'MISSING_API_KEY',
        });
      }

      const safeMime =
        typeof mimeType === 'string' && mimeType.trim().length > 0
          ? mimeType
          : 'audio/wav';
      const tuningArr = Array.isArray(tuning) && tuning.length === 6
        ? tuning
        : ['E2', 'A2', 'D3', 'G3', 'B3', 'E4'];
      const capoNum = typeof capo === 'number' ? Math.max(0, Math.min(12, capo)) : 0;

      const hintSummary = dspHints
        ? `Local acoustic onset analysis hints: duration=${dspHints.durationSec}s, estimatedTempo=${dspHints.estimatedTempo} BPM, detectedNotes=${JSON.stringify(
            (dspHints.detectedNotes ?? []).slice(0, 60),
          )}`
        : 'No local DSP hints provided.';

      const prompt = [
        'You are a master guitar transcriber and studio musician.',
        'Listen carefully to the attached guitar audio/video recording and transcribe it into an accurate, playable 6-string guitar tablature.',
        `Tuning (strings 6 to 1): ${tuningArr.join(', ')}. Capo: fret ${capoNum}.`,
        `Original filename: ${fileName || 'uploaded_performance'}.`,
        hintSummary,
        'Rules:',
        '- string 1 is High E (thinnest string), string 6 is Low E (thickest bass string).',
        '- fret must be an integer 0..24.',
        '- startBeat is 0-based inside each measure (e.g. 0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5).',
        '- Group simultaneous chord plucks or strums into the same event.',
        '- Assign realistic left-hand finger numbers (1=index, 2=middle, 3=ring, 4=pinky) for fretted notes (omit or null for open fret 0).',
        '- Provide chordName on each measure where identifiable (e.g. C, G, Am, F, Em, Dm7).',
        '- Keep title concise in Chinese or original song title.',
      ].join('\n');

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: safeMime,
                data: audioBase64,
              },
            },
            { text: prompt },
          ],
        },
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING, description: 'Concise song or riff title' },
              tempo: { type: Type.INTEGER, description: 'Tempo in BPM (40..200)' },
              timeSignature: { type: Type.STRING, description: 'e.g. 4/4 or 3/4' },
              measures: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    beats: { type: Type.INTEGER, description: 'Beats per measure, usually 4 or 3' },
                    chordName: { type: Type.STRING, description: 'Chord symbol if applicable' },
                    events: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          startBeat: { type: Type.NUMBER },
                          durationBeats: { type: Type.NUMBER },
                          notes: {
                            type: Type.ARRAY,
                            items: {
                              type: Type.OBJECT,
                              properties: {
                                string: { type: Type.INTEGER, description: '1..6 (1=high E)' },
                                fret: { type: Type.INTEGER, description: '0..24' },
                                finger: { type: Type.INTEGER, description: '1..4 when fret > 0' },
                                technique: {
                                  type: Type.STRING,
                                  description: 'normal, hammer, pull, slide, bend, vibrato, palm-mute, harmonic',
                                },
                              },
                              required: ['string', 'fret'],
                            },
                          },
                        },
                        required: ['startBeat', 'durationBeats', 'notes'],
                      },
                    },
                  },
                  required: ['beats', 'events'],
                },
              },
            },
            required: ['title', 'tempo', 'timeSignature', 'measures'],
          },
        },
      });

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        return res.status(502).json({
          error: 'Gemini 未返回有效的吉他谱结构，请重试或改用本地声学扒谱。',
        });
      }

      const parsed = JSON.parse(rawText);
      const validMeasures = Array.isArray(parsed.measures)
        ? parsed.measures.map((m: Record<string, unknown>, mIdx: number) => ({
            id: `ai-m-${Date.now()}-${mIdx}`,
            index: mIdx,
            beats: Math.max(1, Math.min(12, Number(m.beats) || 4)),
            chordName: typeof m.chordName === 'string' ? m.chordName : undefined,
            events: Array.isArray(m.events)
              ? m.events.map((ev: Record<string, unknown>, eIdx: number) => ({
                  id: `ai-ev-${mIdx}-${eIdx}`,
                  startBeat: Math.max(0, Number(ev.startBeat) || 0),
                  durationBeats: Math.max(0.125, Number(ev.durationBeats) || 0.5),
                  notes: Array.isArray(ev.notes)
                    ? ev.notes
                        .map((n: Record<string, unknown>) => {
                          const s = Math.max(1, Math.min(6, Math.round(Number(n.string) || 1)));
                          const f = Math.max(0, Math.min(24, Math.round(Number(n.fret) || 0)));
                          const fingerRaw = Number(n.finger);
                          const finger =
                            f > 0 && fingerRaw >= 1 && fingerRaw <= 4
                              ? (fingerRaw as 1 | 2 | 3 | 4)
                              : undefined;
                          const tech =
                            typeof n.technique === 'string' ? n.technique : 'normal';
                          return { string: s, fret: f, finger, technique: tech };
                        })
                    : [],
                }))
              : [],
          }))
        : [];

      if (validMeasures.length === 0) {
        return res.status(502).json({
          error: '未能从该音频中识别出有效小节，请确保吉他声音清晰。',
        });
      }

      return res.json({
        tab: {
          id: `tab-ai-${Date.now()}`,
          title: parsed.title || 'AI 提取吉他谱',
          tempo: Math.max(40, Math.min(200, Math.round(Number(parsed.tempo) || 96))),
          timeSignature: parsed.timeSignature || '4/4',
          tuning: tuningArr,
          capo: capoNum,
          difficulty: 'AI 智能识别',
          measures: validMeasures,
          source: 'ai',
          createdAt: Date.now(),
        },
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '音频识别服务异常';
      console.error('Transcribe tab error:', err);
      return res.status(500).json({
        error: `AI 扒谱请求失败: ${msg}`,
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Not found');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`FretCraft server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
