import { execFile } from "node:child_process";
import sharp from "sharp";
import { extractReceipt } from "../lib/receipt-ocr";

let running = 0;
export async function recognizeImage(bytes: Buffer) {
  // Bound concurrent native processes and input size. Never pass filenames,
  // receipt text or credentials on the command line.
  if (running >= 2) return {};
  running++;
  try {
    const image = await sharp(bytes, { limitInputPixels: 40_000_000 })
      .rotate()
      .resize({
        width: 2200,
        height: 2800,
        fit: "inside",
        withoutEnlargement: true,
      })
      .flatten({ background: "white" })
      .grayscale()
      .png()
      .toBuffer();
    const text = await new Promise<string>((resolve, reject) => {
      const proc = execFile(
        "tesseract",
        ["stdin", "stdout", "-l", "chi_sim+eng", "--psm", "6"],
        {
          timeout: 10000,
          killSignal: "SIGKILL",
          maxBuffer: 256 * 1024,
          env: {
            NODE_ENV: process.env.NODE_ENV,
            PATH: process.env.PATH,
            TESSDATA_PREFIX: process.env.TESSDATA_PREFIX,
            OMP_THREAD_LIMIT: "1",
          },
        },
        (error, stdout) => (error ? reject(error) : resolve(stdout)),
      );
      proc.stdin!.on("error", reject);
      proc.stdin!.end(image);
    });
    return extractReceipt(text);
  } catch {
    // Missing engine, timeout and unreadable scans all allow manual entry.
    return {};
  } finally {
    running--;
  }
}
