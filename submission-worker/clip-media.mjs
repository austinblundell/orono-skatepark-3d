// Parse only local video bytes. None of the network-backed input formats are enabled.
import {BufferSource, EncodedPacketSink, Input, MP4, QTFF, WEBM} from 'mediabunny';

export async function inspectClip(bytes) {
  const input = new Input({source: new BufferSource(bytes), formats: [MP4, QTFF, WEBM]});
  try {
    const format = await input.getFormat();
    const video = await input.getPrimaryVideoTrack();
    if (!video || !await video.getCodec()) throw Error();
    const packet = await new EncodedPacketSink(video).getFirstPacket();
    if (!packet?.data.byteLength || await video.computeDuration() <= 0) throw Error();
    // Check both the presentation/container duration and the end of the actual
    // audio/video samples. A duration supplied by the browser is never used.
    const end = await input.computeDuration();
    const duration = Math.max(end, await input.getDurationFromMetadata() || 0);
    if (!Number.isFinite(duration) || duration <= 0) throw Error();
    if (duration > 30.000001) return {error: 'Trim the clip to 30 seconds or less.'};
    return {duration, type: format === WEBM ? 'video/webm' : format === QTFF ? 'video/quicktime' : 'video/mp4'};
  } catch {
    return {error: 'Choose a readable MP4, MOV or WebM video.'};
  } finally {
    input.dispose();
  }
}
