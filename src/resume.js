import path from 'node:path';
// 直接引用实现文件，避开 pdf-parse 入口文件在 ESM 下触发的示例 PDF 读取逻辑。
import pdfParse from 'pdf-parse/lib/pdf-parse.js';
import mammoth from 'mammoth';
import { cleanText } from './utils.js';

export const RESUME_MAX_BYTES = 10 * 1024 * 1024;
export const RESUME_EXTENSIONS = ['.pdf', '.docx', '.txt', '.md', '.markdown'];

export function resumeExtension(originalName) {
  return path.extname(String(originalName || '')).toLowerCase();
}

export function isSupportedResume(originalName) {
  return RESUME_EXTENSIONS.includes(resumeExtension(originalName));
}

function decodePlainText(buffer) {
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return buffer.subarray(3).toString('utf8');
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    try {
      return new TextDecoder('gbk').decode(buffer);
    } catch {
      return buffer.toString('utf8');
    }
  }
}

export function normalizeResumeText(text) {
  return cleanText(text)
    .replace(/\n{3,}/g, '\n\n')
    .slice(0, 120000);
}

export async function extractResumeText(buffer, originalName) {
  const extension = resumeExtension(originalName);
  if (!isSupportedResume(originalName)) {
    throw new Error('仅支持 PDF、DOCX、TXT、MD 格式的简历');
  }
  if (!buffer?.length) {
    throw new Error('上传的文件是空的');
  }
  if (buffer.length > RESUME_MAX_BYTES) {
    throw new Error('简历文件不能超过 10MB');
  }
  let text = '';
  if (extension === '.pdf') {
    try {
      const result = await pdfParse(buffer);
      text = result.text;
    } catch {
      throw new Error('PDF 解析失败，可能是扫描件或加密文件；可以改为上传 DOCX/TXT，或手动粘贴简历正文');
    }
  } else if (extension === '.docx') {
    try {
      const result = await mammoth.extractRawText({ buffer });
      text = result.value;
    } catch {
      throw new Error('DOCX 解析失败，请确认文件未损坏，或改为上传 PDF/TXT');
    }
  } else {
    text = decodePlainText(buffer);
  }
  return normalizeResumeText(text);
}
