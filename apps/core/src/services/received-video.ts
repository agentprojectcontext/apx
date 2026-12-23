// How ffmpeg may open a video somebody sent: only as an ordinary recording. A playlist labelled as a video would make
// it read other files, and a rare codec or a huge frame reaches decoders no phone's recording needs.

const FORMATS = ["mov", "matroska", "webm", "avi", "mpegts", "mpeg", "flv", "ogg"];
/** Decoders by name: builds differ in which one they pick for a codec, so each codec lists all of its own. */
const CODECS = [
  ...["h264", "hevc", "vp8", "libvpx", "vp9", "libvpx-vp9", "av1", "libdav1d", "libaom-av1", "mpeg4"],
  ...["aac", "aac_fixed", "aac_at", "mp3", "mp3float", "mp3_at", "opus", "libopus", "vorbis", "libvorbis"],
  ...["ac3", "eac3", "alac", "flac", "amrnb", "amrwb", "libopencore_amrnb", "libopencore_amrwb"],
  ...["pcm_s16le", "pcm_s16be", "pcm_s24le", "pcm_alaw", "pcm_mulaw"],
];
/** Above 4K, below 8K: a decoder keeps several whole frames in memory. */
const MAX_PIXELS = 16_000_000;

/** ffmpeg's arguments to open `file`, with the options that go before it. */
export const receivedVideo = (file: string, before: string[] = []): string[] => [
  "-nostdin",
  "-hide_banner",
  "-loglevel",
  "error",
  "-protocol_whitelist",
  "file",
  "-format_whitelist",
  FORMATS.join(","),
  "-codec_whitelist",
  CODECS.join(","),
  "-max_pixels",
  String(MAX_PIXELS),
  "-threads",
  "2",
  ...before,
  "-i",
  // A name is never read as another protocol.
  `file:${file}`,
];
