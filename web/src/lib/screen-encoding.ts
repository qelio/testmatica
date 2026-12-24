// Один кодек на дорожку. Второй кодировщик на слабой машине отнимает время у первого.
export function screenEncoding() {
  const codecs = typeof RTCRtpSender === "undefined" ? [] : RTCRtpSender.getCapabilities?.("video")?.codecs ?? [];
  const h264 = codecs.some((codec) =>
    codec.mimeType.toLowerCase() === "video/h264" &&
    /(?:^|;)\s*packetization-mode=1(?:;|$)/i.test(codec.sdpFmtpLine ?? ""),
  );
  return {
    videoCodec: h264 ? "h264" as const : "vp8" as const,
    backupCodec: false as const,
    simulcast: false,
    degradationPreference: "maintain-resolution" as const,
    screenShareEncoding: { maxFramerate: 4, maxBitrate: 1_200_000 },
  };
}
