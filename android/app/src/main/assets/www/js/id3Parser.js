/**
 * Zero-dependency ID3v2 (v2.2, v2.3, v2.4) & ID3v1 parser for browser File objects
 * and Node.js testing. Uses file.slice() so only tag headers are read into memory.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ID3Parser = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function readSynchsafe(bytes, offset) {
    return (
      ((bytes[offset] & 0x7f) << 21) |
      ((bytes[offset + 1] & 0x7f) << 14) |
      ((bytes[offset + 2] & 0x7f) << 7) |
      (bytes[offset + 3] & 0x7f)
    );
  }

  function readUint32BE(bytes, offset) {
    return (
      ((bytes[offset] << 24) >>> 0) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]
    );
  }

  function readUint24BE(bytes, offset) {
    return (bytes[offset] << 16) | (bytes[offset + 1] << 8) | bytes[offset + 2];
  }

  function deunsync(bytes) {
    const out = [];
    for (let i = 0; i < bytes.length; i++) {
      out.push(bytes[i]);
      if (bytes[i] === 0xff && i + 1 < bytes.length && bytes[i + 1] === 0x00) {
        i++;
      }
    }
    return new Uint8Array(out);
  }

  function decodeText(bytes, encoding) {
    if (!bytes || bytes.length === 0) return '';
    try {
      if (encoding === 0) {
        // ISO-8859-1
        let str = '';
        for (let i = 0; i < bytes.length; i++) {
          if (bytes[i] === 0) break;
          str += String.fromCharCode(bytes[i]);
        }
        return str.trim();
      }
      if (encoding === 1) {
        // UTF-16 with BOM
        if (bytes.length < 2) return '';
        const littleEndian = bytes[0] === 0xff && bytes[1] === 0xfe;
        const bigEndian = bytes[0] === 0xfe && bytes[1] === 0xff;
        const start = littleEndian || bigEndian ? 2 : 0;
        const decoder = new TextDecoder(littleEndian ? 'utf-16le' : 'utf-16be');
        const slice = trimDoubleNull(bytes.subarray(start));
        return decoder.decode(slice).replace(/\0/g, '').trim();
      }
      if (encoding === 2) {
        // UTF-16BE without BOM
        const decoder = new TextDecoder('utf-16be');
        const slice = trimDoubleNull(bytes);
        return decoder.decode(slice).replace(/\0/g, '').trim();
      }
      // encoding === 3 (UTF-8)
      const decoder = new TextDecoder('utf-8');
      const end = bytes.indexOf(0);
      const slice = end === -1 ? bytes : bytes.subarray(0, end);
      return decoder.decode(slice).replace(/\0/g, '').trim();
    } catch (_) {
      return '';
    }
  }

  function trimDoubleNull(bytes) {
    for (let i = 0; i + 1 < bytes.length; i += 2) {
      if (bytes[i] === 0 && bytes[i + 1] === 0) {
        return bytes.subarray(0, i);
      }
    }
    return bytes;
  }

  function findNullTerminatedEnd(bytes, start, encoding) {
    if (encoding === 1 || encoding === 2) {
      for (let i = start; i + 1 < bytes.length; i += 2) {
        if (bytes[i] === 0 && bytes[i + 1] === 0) {
          return i + 2;
        }
      }
      return bytes.length;
    }
    for (let i = start; i < bytes.length; i++) {
      if (bytes[i] === 0) return i + 1;
    }
    return bytes.length;
  }

  function inferImageMime(imgBytes, hint) {
    if (imgBytes.length >= 4) {
      if (imgBytes[0] === 0xff && imgBytes[1] === 0xd8) return 'image/jpeg';
      if (
        imgBytes[0] === 0x89 &&
        imgBytes[1] === 0x50 &&
        imgBytes[2] === 0x4e &&
        imgBytes[3] === 0x47
      ) {
        return 'image/png';
      }
      if (imgBytes[0] === 0x47 && imgBytes[1] === 0x49 && imgBytes[2] === 0x46) {
        return 'image/gif';
      }
      if (
        imgBytes[0] === 0x52 &&
        imgBytes[1] === 0x49 &&
        imgBytes[2] === 0x46 &&
        imgBytes[3] === 0x46
      ) {
        return 'image/webp';
      }
    }
    if (hint) {
      const lower = hint.toLowerCase();
      if (lower.includes('png')) return 'image/png';
      if (lower.includes('jpg') || lower.includes('jpeg')) return 'image/jpeg';
      if (lower.includes('webp')) return 'image/webp';
      if (lower.includes('gif')) return 'image/gif';
      if (lower.startsWith('image/')) return lower;
    }
    return 'image/jpeg';
  }

  function isValidFrameId(bytes, offset, length) {
    if (offset + length > bytes.length) return false;
    for (let i = 0; i < length; i++) {
      const c = bytes[offset + i];
      const isUpper = c >= 0x41 && c <= 0x5a;
      const isDigit = c >= 0x30 && c <= 0x39;
      if (!isUpper && !isDigit) return false;
    }
    return true;
  }

  function parseApicFrame(data, isV22) {
    if (data.length < 6) return null;
    const encoding = data[0];
    let pos = 1;
    let mimeHint = '';

    if (isV22) {
      mimeHint = String.fromCharCode(data[1], data[2], data[3]);
      pos = 4;
    } else {
      const mimeEnd = data.indexOf(0, pos);
      if (mimeEnd === -1) return null;
      for (let i = pos; i < mimeEnd; i++) {
        mimeHint += String.fromCharCode(data[i]);
      }
      pos = mimeEnd + 1;
    }

    if (pos >= data.length) return null;
    const picType = data[pos];
    pos += 1;

    pos = findNullTerminatedEnd(data, pos, encoding);
    if (pos >= data.length) return null;

    // Some malformed tags start image bytes right after a stray 0x00
    let imgBytes = data.subarray(pos);
    if (
      imgBytes.length > 4 &&
      imgBytes[0] === 0x00 &&
      ((imgBytes[1] === 0xff && imgBytes[2] === 0xd8) ||
        (imgBytes[1] === 0x89 && imgBytes[2] === 0x50))
    ) {
      imgBytes = imgBytes.subarray(1);
    }
    if (imgBytes.length < 16) return null;

    return {
      picType,
      mime: inferImageMime(imgBytes, mimeHint),
      data: imgBytes
    };
  }

  function parseID3v2Buffer(tagBytes) {
    const result = {
      title: '',
      artist: '',
      album: '',
      cover: null // { mime, data: Uint8Array, picType }
    };

    if (
      tagBytes.length < 10 ||
      tagBytes[0] !== 0x49 ||
      tagBytes[1] !== 0x44 ||
      tagBytes[2] !== 0x33
    ) {
      return result;
    }

    const majorVersion = tagBytes[3];
    const flags = tagBytes[5];
    const tagSize = readSynchsafe(tagBytes, 6);
    const hasGlobalUnsync = (flags & 0x80) !== 0;
    const hasExtHeader = (flags & 0x40) !== 0;

    let body = tagBytes.subarray(10, Math.min(tagBytes.length, 10 + tagSize));
    if (hasGlobalUnsync && majorVersion <= 3) {
      body = deunsync(body);
    }

    let offset = 0;
    if (hasExtHeader && body.length >= 4) {
      const extSize =
        majorVersion === 4 ? readSynchsafe(body, 0) : readUint32BE(body, 0);
      offset += majorVersion === 4 ? extSize : extSize + 4;
    }

    let bestCoverPriority = -1;

    while (offset < body.length) {
      if (body[offset] === 0x00) break; // Padding reached

      let frameId = '';
      let frameSize = 0;
      let headerLen = 0;
      let frameUnsync = false;

      if (majorVersion === 2) {
        if (offset + 6 > body.length || !isValidFrameId(body, offset, 3)) break;
        frameId = String.fromCharCode(
          body[offset],
          body[offset + 1],
          body[offset + 2]
        );
        frameSize = readUint24BE(body, offset + 3);
        headerLen = 6;
      } else {
        if (offset + 10 > body.length || !isValidFrameId(body, offset, 4)) break;
        frameId = String.fromCharCode(
          body[offset],
          body[offset + 1],
          body[offset + 2],
          body[offset + 3]
        );
        if (majorVersion === 4) {
          const synchSize = readSynchsafe(body, offset + 4);
          const rawSize = readUint32BE(body, offset + 4);
          if (
            synchSize !== rawSize &&
            offset + 10 + rawSize <= body.length &&
            (offset + 10 + rawSize === body.length ||
              body[offset + 10 + rawSize] === 0x00 ||
              isValidFrameId(body, offset + 10 + rawSize, 4))
          ) {
            frameSize = rawSize;
          } else {
            frameSize = synchSize;
          }
          const fFlags2 = body[offset + 9];
          frameUnsync = (fFlags2 & 0x02) !== 0;
        } else {
          frameSize = readUint32BE(body, offset + 4);
        }
        headerLen = 10;
      }

      if (frameSize <= 0 || offset + headerLen + frameSize > body.length) break;

      let frameData = body.subarray(offset + headerLen, offset + headerLen + frameSize);
      if (frameUnsync || (hasGlobalUnsync && majorVersion === 4)) {
        frameData = deunsync(frameData);
      }

      if (frameId === 'TIT2' || frameId === 'TT2') {
        result.title = decodeText(frameData.subarray(1), frameData[0]);
      } else if (frameId === 'TPE1' || frameId === 'TP1') {
        result.artist = decodeText(frameData.subarray(1), frameData[0]);
      } else if (frameId === 'TALB' || frameId === 'TAL') {
        result.album = decodeText(frameData.subarray(1), frameData[0]);
      } else if (frameId === 'APIC' || frameId === 'PIC') {
        const parsed = parseApicFrame(frameData, frameId === 'PIC');
        if (parsed) {
          // Prefer Front Cover (type 3), then any cover if none yet
          const priority = parsed.picType === 3 ? 2 : parsed.picType === 0 ? 1 : 0;
          if (!result.cover || priority > bestCoverPriority) {
            result.cover = parsed;
            bestCoverPriority = priority;
          }
        }
      }

      offset += headerLen + frameSize;
    }

    return result;
  }

  function parseID3v1Buffer(tailBytes) {
    const out = { title: '', artist: '', album: '' };
    if (
      tailBytes.length < 128 ||
      tailBytes[0] !== 0x54 ||
      tailBytes[1] !== 0x41 ||
      tailBytes[2] !== 0x47
    ) {
      return out;
    }
    out.title = decodeText(tailBytes.subarray(3, 33), 0);
    out.artist = decodeText(tailBytes.subarray(33, 63), 0);
    out.album = decodeText(tailBytes.subarray(63, 93), 0);
    return out;
  }

  function parseFilenameMeta(filename) {
    const base = filename.replace(/\.[^/.]+$/, '').trim();
    const cleaned = base.replace(/^\d{1,3}[\s._-]+/, '');
    const dashParts = cleaned.split(/\s+-\s+/);
    if (dashParts.length >= 2) {
      return {
        artist: dashParts[0].trim(),
        title: dashParts.slice(1).join(' - ').trim()
      };
    }
    return { artist: 'Unknown Artist', title: cleaned || base };
  }

  /**
   * Generate a deterministic, rich vinyl label SVG data URL when an MP3 lacks embedded cover art.
   */
  function createFallbackCoverDataUrl(title, artist) {
    const seedStr = `${title}|${artist}`;
    let hash = 2166136261;
    for (let i = 0; i < seedStr.length; i++) {
      hash ^= seedStr.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    const hue1 = Math.abs(hash) % 360;
    const hue2 = (hue1 + 42) % 360;
    const initials = (title || 'MP3')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0].toUpperCase())
      .join('');

    const esc = (s) =>
      String(s || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');

    const shortTitle = esc((title || 'Unknown Track').slice(0, 18));
    const shortArtist = esc((artist || 'Local MP3').slice(0, 20));

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240">
      <defs>
        <radialGradient id="g" cx="35%" cy="30%" r="75%">
          <stop offset="0%" stop-color="hsl(${hue1}, 78%, 58%)"/>
          <stop offset="65%" stop-color="hsl(${hue2}, 70%, 36%)"/>
          <stop offset="100%" stop-color="hsl(${hue2}, 62%, 18%)"/>
        </radialGradient>
      </defs>
      <rect width="240" height="240" fill="url(#g)"/>
      <circle cx="120" cy="120" r="102" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="1.5"/>
      <circle cx="120" cy="120" r="88" fill="none" stroke="rgba(255,255,255,0.12)" stroke-width="1" stroke-dasharray="4 4"/>
      <text x="120" y="90" text-anchor="middle" fill="rgba(255,255,255,0.92)" font-family="system-ui, sans-serif" font-size="38" font-weight="800" letter-spacing="2">${esc(initials || 'LP')}</text>
      <text x="120" y="156" text-anchor="middle" fill="#ffffff" font-family="system-ui, sans-serif" font-size="13" font-weight="700">${shortTitle}</text>
      <text x="120" y="176" text-anchor="middle" fill="rgba(255,255,255,0.78)" font-family="system-ui, sans-serif" font-size="11" font-weight="500">${shortArtist}</text>
    </svg>`;

    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }

  const SUPPORTED_AUDIO_EXTENSIONS = [
    '.mp3',
    '.wav',
    '.flac',
    '.m4a',
    '.aac',
    '.ogg',
    '.oga',
    '.opus',
    '.webm',
    '.mp4',
    '.wma'
  ];

  function isSupportedAudioFile(fileName, mimeType) {
    const lower = String(fileName || '').toLowerCase();
    if (SUPPORTED_AUDIO_EXTENSIONS.some((ext) => lower.endsWith(ext))) {
      return true;
    }
    if (mimeType && String(mimeType).toLowerCase().startsWith('audio/')) {
      return true;
    }
    return false;
  }

  function readUint32LE(bytes, offset) {
    return (
      (bytes[offset] |
        (bytes[offset + 1] << 8) |
        (bytes[offset + 2] << 16) |
        (bytes[offset + 3] << 24)) >>>
      0
    );
  }

  function parseVorbisComments(bytes, result) {
    if (bytes.length < 8) return;
    const decoder = new TextDecoder('utf-8');
    let pos = 0;
    const vendorLen = readUint32LE(bytes, pos);
    pos += 4 + vendorLen;
    if (pos + 4 > bytes.length) return;
    const count = readUint32LE(bytes, pos);
    pos += 4;
    for (let i = 0; i < count && pos + 4 <= bytes.length; i++) {
      const len = readUint32LE(bytes, pos);
      pos += 4;
      if (pos + len > bytes.length) break;
      const entry = decoder.decode(bytes.subarray(pos, pos + len));
      pos += len;
      const eq = entry.indexOf('=');
      if (eq === -1) continue;
      const key = entry.slice(0, eq).toUpperCase();
      const val = entry.slice(eq + 1).trim();
      if (key === 'TITLE' && !result.title) result.title = val;
      else if (key === 'ARTIST' && !result.artist) result.artist = val;
      else if (key === 'ALBUM' && !result.album) result.album = val;
      else if (key === 'METADATA_BLOCK_PICTURE' && !result.cover) {
        try {
          const binStr = atob(val);
          const raw = new Uint8Array(binStr.length);
          for (let b = 0; b < binStr.length; b++) raw[b] = binStr.charCodeAt(b);
          const pic = parseFlacPictureBlock(raw);
          if (pic) result.cover = pic;
        } catch (_) {}
      }
    }
  }

  function parseFlacPictureBlock(bytes) {
    if (bytes.length < 32) return null;
    let pos = 0;
    const picType = readUint32BE(bytes, pos);
    pos += 4;
    const mimeLen = readUint32BE(bytes, pos);
    pos += 4;
    if (pos + mimeLen + 4 > bytes.length) return null;
    const mimeHint = new TextDecoder('ascii').decode(
      bytes.subarray(pos, pos + mimeLen)
    );
    pos += mimeLen;
    const descLen = readUint32BE(bytes, pos);
    pos += 4 + descLen + 16; // skip width, height, depth, colors
    if (pos + 4 > bytes.length) return null;
    const dataLen = readUint32BE(bytes, pos);
    pos += 4;
    if (dataLen <= 16 || pos + dataLen > bytes.length) return null;
    const imgBytes = bytes.subarray(pos, pos + dataLen);
    return {
      picType,
      mime: inferImageMime(imgBytes, mimeHint),
      data: imgBytes
    };
  }

  function parseFlacBuffer(bytes) {
    const result = { title: '', artist: '', album: '', cover: null };
    if (
      bytes.length < 8 ||
      bytes[0] !== 0x66 ||
      bytes[1] !== 0x4c ||
      bytes[2] !== 0x61 ||
      bytes[3] !== 0x43
    ) {
      return result;
    }
    let pos = 4;
    while (pos + 4 <= bytes.length) {
      const headerByte = bytes[pos];
      const isLast = (headerByte & 0x80) !== 0;
      const blockType = headerByte & 0x7f;
      const blockLen = readUint24BE(bytes, pos + 1);
      pos += 4;
      if (pos + blockLen > bytes.length) break;
      const blockData = bytes.subarray(pos, pos + blockLen);
      if (blockType === 4) {
        parseVorbisComments(blockData, result);
      } else if (blockType === 6 && !result.cover) {
        result.cover = parseFlacPictureBlock(blockData);
      }
      pos += blockLen;
      if (isLast) break;
    }
    return result;
  }

  function parseMp4Buffer(bytes) {
    const result = { title: '', artist: '', album: '', cover: null };
    const decoder = new TextDecoder('utf-8');
    const containers = new Set(['moov', 'udta', 'meta', 'ilst']);

    function walkBoxes(start, end) {
      let pos = start;
      while (pos + 8 <= end) {
        let size = readUint32BE(bytes, pos);
        const type = String.fromCharCode(
          bytes[pos + 4],
          bytes[pos + 5],
          bytes[pos + 6],
          bytes[pos + 7]
        );
        if (size === 0) size = end - pos;
        if (size < 8 || pos + size > end) break;

        if (containers.has(type)) {
          const childStart = type === 'meta' ? pos + 12 : pos + 8;
          walkBoxes(childStart, pos + size);
        } else if (
          type === '\u00a9nam' ||
          type === '\u00a9ART' ||
          type === '\u00a9alb' ||
          type === 'covr'
        ) {
          // Look for inner 'data' atom
          let subPos = pos + 8;
          const itemEnd = pos + size;
          while (subPos + 16 <= itemEnd) {
            const subSize = readUint32BE(bytes, subPos);
            const subType = String.fromCharCode(
              bytes[subPos + 4],
              bytes[subPos + 5],
              bytes[subPos + 6],
              bytes[subPos + 7]
            );
            if (subSize < 8 || subPos + subSize > itemEnd) break;
            if (subType === 'data' && subSize > 16) {
              const payload = bytes.subarray(subPos + 16, subPos + subSize);
              if (type === '\u00a9nam') result.title = decoder.decode(payload).trim();
              else if (type === '\u00a9ART') result.artist = decoder.decode(payload).trim();
              else if (type === '\u00a9alb') result.album = decoder.decode(payload).trim();
              else if (type === 'covr' && !result.cover && payload.length > 16) {
                result.cover = {
                  picType: 3,
                  mime: inferImageMime(payload, ''),
                  data: payload
                };
              }
            }
            subPos += subSize;
          }
        }
        pos += size;
      }
    }

    walkBoxes(0, bytes.length);
    return result;
  }

  /**
   * Reads metadata and embedded cover art from a browser File object
   * across MP3, FLAC, M4A/MP4, WAV, OGG/OPUS, etc.
   */
  async function parseFile(file) {
    const fallback = parseFilenameMeta(file.name);
    let title = '';
    let artist = '';
    let album = '';
    let coverUrl = null;
    let hasEmbeddedCover = false;

    try {
      const headerSlice = await file.slice(0, 12).arrayBuffer();
      const headerBytes = new Uint8Array(headerSlice);

      if (
        headerBytes.length >= 10 &&
        headerBytes[0] === 0x49 &&
        headerBytes[1] === 0x44 &&
        headerBytes[2] === 0x33
      ) {
        const tagSize = readSynchsafe(headerBytes, 6);
        const safeCap = Math.min(file.size, 10 + tagSize, 16 * 1024 * 1024);
        const fullTagBuf = await file.slice(0, safeCap).arrayBuffer();
        const parsed = parseID3v2Buffer(new Uint8Array(fullTagBuf));
        title = parsed.title;
        artist = parsed.artist;
        album = parsed.album;
        if (parsed.cover) {
          const blob = new Blob([parsed.cover.data], { type: parsed.cover.mime });
          coverUrl = URL.createObjectURL(blob);
          hasEmbeddedCover = true;
        }
      } else if (
        headerBytes.length >= 4 &&
        headerBytes[0] === 0x66 &&
        headerBytes[1] === 0x4c &&
        headerBytes[2] === 0x61 &&
        headerBytes[3] === 0x43
      ) {
        const safeCap = Math.min(file.size, 4 * 1024 * 1024);
        const flacBuf = await file.slice(0, safeCap).arrayBuffer();
        const parsed = parseFlacBuffer(new Uint8Array(flacBuf));
        title = parsed.title;
        artist = parsed.artist;
        album = parsed.album;
        if (parsed.cover) {
          coverUrl = URL.createObjectURL(
            new Blob([parsed.cover.data], { type: parsed.cover.mime })
          );
          hasEmbeddedCover = true;
        }
      } else if (
        headerBytes.length >= 8 &&
        headerBytes[4] === 0x66 &&
        headerBytes[5] === 0x74 &&
        headerBytes[6] === 0x79 &&
        headerBytes[7] === 0x70
      ) {
        const headCap = Math.min(file.size, 2 * 1024 * 1024);
        const headBuf = await file.slice(0, headCap).arrayBuffer();
        let parsed = parseMp4Buffer(new Uint8Array(headBuf));
        if (!parsed.title && !parsed.cover && file.size > headCap) {
          const tailStart = Math.max(0, file.size - 2 * 1024 * 1024);
          const tailBuf = await file.slice(tailStart, file.size).arrayBuffer();
          parsed = parseMp4Buffer(new Uint8Array(tailBuf));
        }
        title = parsed.title;
        artist = parsed.artist;
        album = parsed.album;
        if (parsed.cover) {
          coverUrl = URL.createObjectURL(
            new Blob([parsed.cover.data], { type: parsed.cover.mime })
          );
          hasEmbeddedCover = true;
        }
      }

      if ((!title || !artist) && file.size >= 128) {
        const tailBuf = await file.slice(file.size - 128, file.size).arrayBuffer();
        const v1 = parseID3v1Buffer(new Uint8Array(tailBuf));
        if (!title && v1.title) title = v1.title;
        if (!artist && v1.artist) artist = v1.artist;
        if (!album && v1.album) album = v1.album;
      }
    } catch (_) {
      // Ignore malformed tag and fall back to filename metadata
    }

    const finalTitle = title || fallback.title;
    const finalArtist = artist || fallback.artist;
    if (!coverUrl) {
      coverUrl = createFallbackCoverDataUrl(finalTitle, finalArtist);
    }

    return {
      title: finalTitle,
      artist: finalArtist,
      album: album || '',
      coverUrl,
      hasEmbeddedCover
    };
  }

  function parseSlices(headerBytes, tailBytes, filename) {
    const fallback = parseFilenameMeta(filename);
    let title = '';
    let artist = '';
    let album = '';
    let coverUrl = null;
    let hasEmbeddedCover = false;

    try {
      if (headerBytes && headerBytes.length >= 10) {
        let parsed = null;
        if (
          headerBytes[0] === 0x49 &&
          headerBytes[1] === 0x44 &&
          headerBytes[2] === 0x33
        ) {
          parsed = parseID3v2Buffer(headerBytes);
        } else if (
          headerBytes[0] === 0x66 &&
          headerBytes[1] === 0x4c &&
          headerBytes[2] === 0x61 &&
          headerBytes[3] === 0x43
        ) {
          parsed = parseFlacBuffer(headerBytes);
        } else if (
          headerBytes[4] === 0x66 &&
          headerBytes[5] === 0x74 &&
          headerBytes[6] === 0x79 &&
          headerBytes[7] === 0x70
        ) {
          parsed = parseMp4Buffer(headerBytes);
        }

        if (parsed) {
          title = parsed.title;
          artist = parsed.artist;
          album = parsed.album;
          if (parsed.cover) {
            const blob = new Blob([parsed.cover.data], { type: parsed.cover.mime });
            coverUrl = URL.createObjectURL(blob);
            hasEmbeddedCover = true;
          }
        }
      }

      if ((!title || !artist) && tailBytes && tailBytes.length >= 128) {
        const v1 = parseID3v1Buffer(tailBytes);
        if (!title && v1.title) title = v1.title;
        if (!artist && v1.artist) artist = v1.artist;
        if (!album && v1.album) album = v1.album;
      }
    } catch (_) {}

    const finalTitle = title || fallback.title;
    const finalArtist = artist || fallback.artist;
    if (!coverUrl) {
      coverUrl = createFallbackCoverDataUrl(finalTitle, finalArtist);
    }

    return {
      title: finalTitle,
      artist: finalArtist,
      album: album || '',
      coverUrl,
      hasEmbeddedCover
    };
  }

  return {
    SUPPORTED_AUDIO_EXTENSIONS,
    isSupportedAudioFile,
    parseID3v2Buffer,
    parseID3v1Buffer,
    parseFlacBuffer,
    parseMp4Buffer,
    parseFilenameMeta,
    createFallbackCoverDataUrl,
    parseFile,
    parseSlices
  };
}));
