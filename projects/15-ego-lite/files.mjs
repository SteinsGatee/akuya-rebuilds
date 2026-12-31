import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function outputFile(folder, filename) {
  if (typeof filename !== 'string' || !/^[\p{L}\p{N}_-][\p{L}\p{N}_. -]{0,118}$/u.test(filename)) {
    throw Error('只能指定空间导出目录中的文件名，不能携带路径');
  }
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  if (!lstatSync(folder).isDirectory()) throw Error('导出目录不能是符号链接');
  const path = join(folder, filename);
  if (existsSync(path)) throw Error('文件已存在，请更换文件名');
  return path;
}

export function savePNG(folder, name, bytes) {
  if (!name?.toLowerCase().endsWith('.png')) throw Error('截图名应以 .png 结尾');
  const file = outputFile(folder, name);
  writeFileSync(file, bytes, { flag:'wx', mode:0o600 });
  return { file, bytes: bytes.length };
}

export async function saveDownload(folder, filename, download, permitted) {
  try {
    const url = new URL(download.url());
    const source = url.protocol === 'blob:' ? url.origin : url.href;
    if (!permitted(source)) throw Error('下载来源超出授权范围');
    const file = outputFile(folder, filename);
    const temp = await download.path();
    if (!temp) throw Error('下载未完成');
    copyFileSync(temp, file, constants.COPYFILE_EXCL);
    return { file, bytes: statSync(file).size };
  } finally {
    await download.delete();
  }
}
