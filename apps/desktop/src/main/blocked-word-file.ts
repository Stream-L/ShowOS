import { readFileSync, statSync } from "node:fs";
import { MAX_BARRAGE_BLOCKED_WORDS, parseBarrageBlockedWords } from "@showos/domain";

const MAX_FILE_BYTES = 1_048_576;

export function readBlockedWordFile(file: string): string[] {
  const stat = statSync(file);
  if (!stat.isFile() || stat.size > MAX_FILE_BYTES) throw new Error("请选择不超过 1 MiB 的 UTF-8 词库文件。");
  const data = readFileSync(file);
  if (data.byteLength > MAX_FILE_BYTES) throw new Error("词库文件超过 1 MiB。");
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(data);
  } catch {
    throw new Error("词库文件必须使用 UTF-8 编码。");
  }
  const words = parseBarrageBlockedWords(text);
  if (words.length > MAX_BARRAGE_BLOCKED_WORDS) {
    throw new Error(`词库超过 ${MAX_BARRAGE_BLOCKED_WORDS} 条上限，请删减后再导入。`);
  }
  return words;
}
