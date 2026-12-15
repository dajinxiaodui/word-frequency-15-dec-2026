// Fastest top-10 word frequency (Node 22, standard library only).
//
// Contract: read the single /input/<id>.in (lowercase a-z words separated
// by whitespace), write /output/<id>.out with the ten most frequent words
// as "<word> <count>", count descending then word ascending (byte order).
// MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR override the directories for
// local testing; the defaults are exactly the grader contract.
//
// Why it is fast:
// - One readFileSync of the whole input into a Buffer; no decoding, no
//   regex, no split, no per-word string allocation during counting.
// - A single byte scan finds word runs and hashes each word on the fly
//   (length-seeded multiply-xor). Words live in a custom open-addressing
//   table keyed by (start, length) byte ranges into the buffer; on a
//   hash hit the bytes are compared in full, so hash collisions --
//   including the crafted equal-hash pairs -- can never merge words,
//   and "constructor" is just bytes, not a prototype hazard.
// - The table is parallel typed arrays (start/length/count/hash) that
//   double at 70% load; probing is linear and cache-friendly.
// - Selection keeps a tiny sorted top-10 list: most distinct words are
//   rejected by one integer comparison against the current 10th count,
//   and byte-order tie-breaks only run for words near the cut.
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";

const inputDir = process.env.MAKEFUN_INPUT_DIR || "/input";
const outputDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";

// Compare two byte ranges in buf lexicographically (a prefix comes first).
function compareRanges(buf, aStart, aLen, bStart, bLen) {
  const n = aLen < bLen ? aLen : bLen;
  for (let i = 0; i < n; i++) {
    const d = buf[aStart + i] - buf[bStart + i];
    if (d !== 0) return d;
  }
  return aLen - bLen;
}

function topTen(buf) {
  // Open-addressing table over typed arrays; slot empty iff lengths[i]===0
  // (a real word has length >= 1).
  let capacity = 1 << 15;
  let mask = capacity - 1;
  let starts = new Int32Array(capacity);
  let lengths = new Int32Array(capacity);
  let counts = new Int32Array(capacity);
  let hashes = new Int32Array(capacity);
  let distinct = 0;

  function grow() {
    const oStarts = starts, oLengths = lengths, oCounts = counts, oHashes = hashes;
    capacity <<= 1;
    mask = capacity - 1;
    starts = new Int32Array(capacity);
    lengths = new Int32Array(capacity);
    counts = new Int32Array(capacity);
    hashes = new Int32Array(capacity);
    for (let i = 0; i < oLengths.length; i++) {
      const len = oLengths[i];
      if (len === 0) continue;
      let slot = oHashes[i] & mask;
      while (lengths[slot] !== 0) slot = (slot + 1) & mask;
      starts[slot] = oStarts[i];
      lengths[slot] = len;
      counts[slot] = oCounts[i];
      hashes[slot] = oHashes[i];
    }
  }

  const n = buf.length;
  let i = 0;
  while (i < n) {
    // Skip whitespace (anything that is not a lowercase letter).
    let c = buf[i];
    if (c < 97 || c > 122) { i++; continue; }
    const start = i;
    // Hash the word while scanning it: length is folded in at the end
    // via the final xor, so equal-prefix long words still separate.
    let h = 0x811c9dc5;
    do {
      h = Math.imul(h ^ c, 0x01000193);
      i++;
      if (i >= n) break;
      c = buf[i];
    } while (c >= 97 && c <= 122);
    const len = i - start;
    h ^= len * 0x9e3779b1;

    let slot = h & mask;
    for (;;) {
      const slotLen = lengths[slot];
      if (slotLen === 0) {
        starts[slot] = start;
        lengths[slot] = len;
        counts[slot] = 1;
        hashes[slot] = h;
        distinct++;
        if (distinct * 10 > capacity * 7) grow();
        break;
      }
      if (slotLen === len && hashes[slot] === h) {
        // Full byte comparison: collisions never merge distinct words.
        const s = starts[slot];
        let same = true;
        for (let k = 0; k < len; k++) {
          if (buf[s + k] !== buf[start + k]) { same = false; break; }
        }
        if (same) { counts[slot]++; break; }
      }
      slot = (slot + 1) & mask;
    }
  }
  return { starts, lengths, counts, distinct };
}

// Pick the top 10 slots: count descending, then word ascending.
// A kept list of at most 10, best first; a candidate must beat the
// current 10th (count, then byte order) to enter.
function selectTop(buf, table) {
  const { starts, lengths, counts } = table;
  const best = []; // slot indices, best first
  for (let slot = 0; slot < lengths.length; slot++) {
    const len = lengths[slot];
    if (len === 0) continue;
    const count = counts[slot];
    if (best.length === 10) {
      const last = best[9];
      if (count < counts[last]) continue;
      if (count === counts[last] &&
          compareRanges(buf, starts[slot], len, starts[last], lengths[last]) >= 0) {
        continue;
      }
    }
    // Insert into the kept list at its sorted position.
    let pos = best.length;
    while (pos > 0) {
      const other = best[pos - 1];
      if (counts[other] > count) break;
      if (counts[other] === count &&
          compareRanges(buf, starts[other], lengths[other], starts[slot], len) < 0) {
        break;
      }
      pos--;
    }
    best.splice(pos, 0, slot);
    if (best.length > 10) best.length = 10;
  }
  return best;
}

function solve(buf) {
  const table = topTen(buf);
  const best = selectTop(buf, table);
  let out = "";
  for (const slot of best) {
    out += buf.toString("latin1", table.starts[slot], table.starts[slot] + table.lengths[slot]);
    out += " " + table.counts[slot] + "\n";
  }
  return out;
}

// Grader contract: exactly one /input/<id>.in -> /output/<id>.out.
// (Every .in present is processed, sorted, so the single-file case is
// the same code path; sorting keeps runs byte-identical.)
mkdirSync(outputDir, { recursive: true });
const inputs = readdirSync(inputDir).filter((name) => name.endsWith(".in")).sort();
for (const name of inputs) {
  const buf = readFileSync(inputDir + "/" + name);
  writeFileSync(outputDir + "/" + name.slice(0, -3) + ".out", solve(buf));
}
