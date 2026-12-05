// One Egg, One Legendary Breakfast — entrypoint.
//
// The entry is a single photograph of a legendary breakfast made from one
// egg and plain kitchen ingredients: a golden rolled omelette, sliced into
// rounds, served with buttered toast soldiers. The photograph was produced
// during the build and ships beside this file as breakfast.png.
//
// This program is intentionally boring and deterministic: it copies the
// shipped photograph byte for byte to /output/entry.png, validates it
// against the competition gate (a whole PNG or JPEG, at most 1 MiB and at
// most 1024x1024 pixels), and proves the copy is identical by comparing
// SHA-256 hashes. No timestamps, no randomness, no network, no input
// beyond the shipped file — so every run writes the exact same bytes.

import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const MAX_BYTES = 1_048_576; // 1 MiB
const MAX_DIMENSION = 1024;

const HERE = dirname(fileURLToPath(import.meta.url));
const SOURCE_PATH = join(HERE, "breakfast.png");
const OUTPUT_DIR = process.env.OUTPUT_DIR ?? "/output";
const OUTPUT_PATH = join(OUTPUT_DIR, "entry.png");

function sha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function fail(message: string): never {
  console.error(`error: ${message}`);
  process.exit(1);
}

// Read the dimensions of a whole PNG from its IHDR chunk.
function pngDimensions(bytes: Buffer): { width: number; height: number } {
  if (bytes.length < 33) fail("PNG file is too short to hold an IHDR chunk");
  if (bytes.toString("ascii", 12, 16) !== "IHDR") {
    fail("PNG file has no IHDR chunk where one was expected");
  }
  return {
    width: bytes.readUInt32BE(16),
    height: bytes.readUInt32BE(20),
  };
}

// Read the dimensions of a whole JPEG from its first SOF marker.
function jpegDimensions(bytes: Buffer): { width: number; height: number } {
  let offset = 2; // skip the SOI marker (FF D8)
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) fail("JPEG file has a malformed marker");
    const marker = bytes[offset + 1];
    // SOF0 (C0), SOF1 (C1) and SOF2 (C2) carry the frame dimensions.
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      return {
        height: bytes.readUInt16BE(offset + 5),
        width: bytes.readUInt16BE(offset + 7),
      };
    }
    // Standalone markers carry no length field; skip them.
    if (
      marker === 0x01 ||
      (marker >= 0xd0 && marker <= 0xd9) ||
      marker === 0x00
    ) {
      offset += 2;
      continue;
    }
    const length = bytes.readUInt16BE(offset + 2);
    if (length < 2) fail("JPEG file has a malformed segment length");
    offset += 2 + length;
  }
  fail("JPEG file has no SOF marker");
}

// Identify the image kind by its magic bytes and return its dimensions.
// A whole JPEG must also end with the EOI marker (FF D9); a whole PNG
// must end with the IEND chunk.
function inspect(bytes: Buffer): { kind: string; width: number; height: number } {
  const isPng =
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a;
  if (isPng) {
    if (!bytes.subarray(bytes.length - 12).equals(Buffer.from("IEND"))) {
      fail("PNG file does not end with an IEND chunk");
    }
    const { width, height } = pngDimensions(bytes);
    return { kind: "PNG", width, height };
  }

  const isJpeg = bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8;
  if (isJpeg) {
    if (
      bytes[bytes.length - 2] !== 0xff ||
      bytes[bytes.length - 1] !== 0xd9
    ) {
      fail("JPEG file does not end with an EOI marker");
    }
    const { width, height } = jpegDimensions(bytes);
    return { kind: "JPEG", width, height };
  }

  fail("breakfast.png is neither a whole PNG nor a whole JPEG");
}

function main(): void {
  let bytes: Buffer;
  try {
    bytes = readFileSync(SOURCE_PATH);
  } catch {
    fail(`cannot read the shipped photograph at ${SOURCE_PATH}`);
  }

  if (bytes.length === 0) fail("the shipped photograph is empty");
  if (bytes.length > MAX_BYTES) {
    fail(
      `the shipped photograph is ${bytes.length} bytes, over the 1 MiB gate`,
    );
  }

  const { kind, width, height } = inspect(bytes);
  if (width > MAX_DIMENSION || height > MAX_DIMENSION) {
    fail(
      `the shipped photograph is ${width}x${height}, over the 1024x1024 gate`,
    );
  }

  mkdirSync(OUTPUT_DIR, { recursive: true });
  writeFileSync(OUTPUT_PATH, bytes);
  chmodSync(OUTPUT_PATH, 0o644);

  // Determinism proof: the output must be byte-identical to the source,
  // and the file actually written must itself pass the gate — re-inspect
  // the written bytes rather than trusting the copy.
  const written = readFileSync(OUTPUT_PATH);
  const sourceHash = sha256(bytes);
  const writtenHash = sha256(written);
  if (written.length !== bytes.length || writtenHash !== sourceHash) {
    fail("the written entry does not match the shipped photograph byte for byte");
  }
  const writtenInfo = inspect(written);
  if (
    writtenInfo.kind !== kind ||
    writtenInfo.width !== width ||
    writtenInfo.height !== height
  ) {
    fail("the written entry does not re-inspect as the same image");
  }

  console.log(`wrote ${OUTPUT_PATH}`);
  console.log(`format: ${kind} ${width}x${height}, ${bytes.length} bytes`);
  console.log(`sha256: ${sourceHash}`);
}

main();
