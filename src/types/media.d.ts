// MediaStreamTrackProcessor is exposed on Window in Chromium (and in workers in WebKit) but the
// TypeScript DOM lib only declares it for workers.
interface MediaStreamTrackProcessorInit {
  track: MediaStreamTrack;
  maxBufferSize?: number;
}

declare class MediaStreamTrackProcessor {
  constructor(init: MediaStreamTrackProcessorInit);
  readonly readable: ReadableStream<VideoFrame>;
}
