import { createServer } from 'vite';
import { randomBytes } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { readZip } from './model.js';

export async function axisCheckpoint(source, destination, open) {
  return modelCheckpoint(source, open, async (bytes, original) => {
    const output = readZip(bytes);
    if (output.up !== '+Y' || output.objName !== original.objName || output.assets.size !== original.assets.size) {
      throw new Error('元のOBJに対応した軸調整済みZIPが必要です。');
    }
    for (const [name, content] of original.assets) {
      if (name !== original.objName && (!output.assets.has(name)
          || !Buffer.from(content).equals(Buffer.from(output.assets.get(name))))) {
        throw new Error('ZIP内のマテリアルまたはテクスチャが一致しません。');
      }
    }
    await writeFile(destination + '.partial', bytes);
    await rename(destination + '.partial', destination);
  }, 'axis');
}

export async function measurementCheckpoint(source, open) {
  return modelCheckpoint(source, open, (bytes) => {
    const { height } = JSON.parse(bytes.toString('utf8'));
    if (!Number.isFinite(height) || height <= 0) throw new Error('2点間の距離を確認してください。');
    return height;
  }, 'measure');
}

async function modelCheckpoint(source, open, save, mode) {
  const token = randomBytes(24).toString('hex');
  const endpoint = `/workflow/${token}/model`;
  const original = await readFile(source);
  const input = readZip(original);
  const byteLimit = mode === 'measure' ? 1024 : 160 * 1024 * 1024;
  const { promise: saved, resolve: complete } = Promise.withResolvers();
  let accepting = false;
  const server = await createServer({
    root: import.meta.dirname,
    server: { host: '127.0.0.1', port: 5174 },
    plugins: [{
      name: 'workflow-handoff',
      configureServer(vite) {
        vite.middlewares.use(endpoint, async (req, res) => {
          if (req.method === 'GET') {
            res.setHeader('Content-Type', 'application/zip');
            res.setHeader('Cache-Control', 'no-store');
            res.end(original);
            return;
          }
          if (req.method !== 'POST' || accepting) {
            res.writeHead(409).end('この工程はすでに完了しています。');
            return;
          }
          accepting = true;
          try {
            let size = 0;
            const parts = [];
            for await (const part of req) {
              size += part.length;
              if (size > byteLimit) throw new Error('送信データが大きすぎます。');
              parts.push(part);
            }
            const result = await save(Buffer.concat(parts), input);
            res.on('finish', () => complete(result));
            res.writeHead(201).end('保存しました');
          } catch (error) {
            accepting = false;
            res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }).end(error.message);
          }
        });
      },
    }],
  });
  try {
    await server.listen();
    const url = new URL(`?workflow=${token}&mode=${mode}`, server.resolvedUrls.local[0]).href;
    console.log(url);
    await open(url);
    return await saved;
  } finally {
    await server.close();
  }
}
