import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { it } from "vitest";
import { MAX_NATIVE_MEDIA_BYTES, nativeMediaSource } from "./native-media";

const wav = Buffer.from(
  "524946462600000057415645666d74201000000001000100401f0000803e00000200100064617461020000000000",
  "hex",
);
const mp4 = Buffer.from("\0\0\0\x14ftypisom\0\0\0\0isom\0\0\0\x08mdat", "latin1");

it("uses the signature and extension to choose one inline player with user controls", () => {
  const ogg = Buffer.from("OggS" + "\0".repeat(26));
  const cases = [
    ["mp3", Buffer.from("fffb9064" + "00".repeat(413), "hex"), "audio/mpeg"],
    ["mp3", Buffer.from("ID3\x04\0\0\0\0\0\0\xff\xfb\x90\x64", "latin1"), "audio/mpeg"],
    ["wav", wav, "audio/wav"],
    ["ogg", ogg, "audio/ogg"],
    ["oga", ogg, "audio/ogg"],
    ["ogv", ogg, "video/ogg"],
    ["flac", Buffer.from("fLaC" + "\0".repeat(38)), "audio/flac"],
    ["m4a", mp4, "audio/mp4"],
    ["mp4", mp4, "video/mp4"],
    ["webm", Buffer.from("1a45dfa39f428681014282847765626d", "hex"), "video/webm"],
  ] as const;
  for (const [extension, bytes, mime] of cases) {
    const { html, baseUrl } = nativeMediaSource(extension, bytes);
    assert.equal(baseUrl, "about:blank");
    const tag = mime.split("/")[0];
    assert.ok(html.includes(`<${tag} controls`));
    assert.match(html, /preload="metadata"/);
    assert.match(html, /playsinline/);
    assert.equal(html.match(/src="/g)?.length, 1);
    assert.ok(html.includes(`src="data:${mime};base64,${bytes.toString("base64")}"`));
    assert.doesNotMatch(html, /autoplay/i);
  }
});

it("keeps the document inert and encodes only the requested byte range", () => {
  const hostile = Buffer.from('"><script>fetch("https://example.com")</script>');
  const bytes = Buffer.concat([hostile, wav, hostile, hostile]).subarray(
    hostile.length,
    -hostile.length,
  );
  const { html } = nativeMediaSource("wav", bytes);
  assert.ok(html.includes(Buffer.concat([wav, hostile]).toString("base64")));
  assert.doesNotMatch(html, /<script|onerror|https?:|file:|blob:|unsafe-inline|<iframe|<object/i);
  const policy = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1];
  assert.ok(policy);
  assert.ok(html.indexOf(policy) < html.indexOf("<audio"));
  const css = html.match(/<style>([^<]+)<\/style>/)?.[1];
  assert.ok(css);
  const hash = createHash("sha256").update(css).digest("base64");
  assert.deepEqual(policy.split("; "), [
    "default-src 'none'",
    "script-src 'none'",
    "connect-src 'none'",
    "object-src 'none'",
    "frame-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "media-src data:",
    `style-src 'sha256-${hash}'`,
  ]);
});

it("rejects foreign, truncated and mismatched signatures before making a document", () => {
  for (const [extension, bytes] of [
    ["pdf", Buffer.from("%PDF-1.7\n...")],
    ["mp4", wav],
    ["wav", Buffer.from("RIFF1234AVI ")],
    ["mp3", Buffer.from("ID3")],
    ["mp3", Buffer.from("ID3<script>alert(1)</script>")],
    ["mp3", Buffer.from("4944330400007f7f7f7ffffb9064", "hex")],
    ["mp3", Buffer.from("49443304000000800000fffb9064", "hex")],
    ["mp3", Buffer.alloc(40, 255)],
    ["mp3", Buffer.from("fff15080" + "00".repeat(12), "hex")],
    ["mp4", Buffer.from("junkftypisom....")],
    ["ogg", Buffer.from("OggS\x01" + "\0".repeat(32))],
    ["flac", Buffer.from("fLaC" + "\0".repeat(16))],
    ["webm", Buffer.from("1a45dfa39f428681014282886d6174726f736b61", "hex")],
    ["webm", Buffer.from("<video src='https://example.com'>")],
    ['mp4" onload="alert(1)', mp4],
  ] as const) {
    assert.throws(() => nativeMediaSource(extension, bytes));
  }
});

it("distinguishes MP4 brands from still images that share the ftyp box", () => {
  const image = Buffer.from(mp4);
  image.write("avif", 8);
  image.write("mif1", 16);
  assert.throws(() => nativeMediaSource("mp4", image));
  assert.throws(() => nativeMediaSource("m4a", image));
  const audio = Buffer.from(mp4);
  audio.write("M4A ", 8);
  audio.write("mp42", 16);
  assert.match(nativeMediaSource("m4a", audio).html, /data:audio\/mp4/);
});

it("bounds the bytes even when metadata understates the file size", () => {
  const bytes = Buffer.alloc(MAX_NATIVE_MEDIA_BYTES + 1);
  wav.copy(bytes);
  assert.throws(() => nativeMediaSource("wav", bytes));
  const { html } = nativeMediaSource("wav", bytes.subarray(0, MAX_NATIVE_MEDIA_BYTES));
  assert.ok(html.length < 12 * 1024 * 1024);
});
