import { t } from "./i18n";

/** Identity belongs to the transport, which can be ahead of the editor's playhead. */
export interface MediaPreviewRequest<P = unknown> {
  requestId: number;
  project: P;
  target: number;
  sourceId: string | null;
  sourcePath: string;
  url: string;
  source: number;
  rate: number;
  play: boolean;
  signal?: AbortSignal;
}

export function isCurrentPreviewRequest<P>(request: MediaPreviewRequest<P>, current: MediaPreviewRequest<P> | null, project: P | null): boolean {
  return current === request && project === request.project && !request.signal?.aborted;
}

/** Share expensive decoding across callers, but never share ownership of its result. */
export function createMediaPreviewRecovery(load: (sourcePath: string) => Promise<string>) {
  const proxies = new Map<string, Promise<string>>();
  return async <P>(request: MediaPreviewRequest<P>, current: () => MediaPreviewRequest<P> | null,
    project: () => P | null, commit: (url: string) => void, onError: (error: unknown) => void): Promise<boolean> => {
    const valid = () => isCurrentPreviewRequest(request, current(), project());
    if (!valid()) return false;
    try {
      let proxy = proxies.get(request.sourcePath);
      if (!proxy) {
        proxy = Promise.resolve().then(() => load(request.sourcePath));
        proxies.set(request.sourcePath, proxy);
        const pending = proxy;
        void proxy.catch(() => { if (proxies.get(request.sourcePath) === pending) proxies.delete(request.sourcePath); });
      }
      const url = await proxy;
      if (!valid()) return false;
      if (url === request.url) throw new Error(t("兼容视频预览仍无法解码，请检查素材文件。"));
      commit(url);
      return true;
    } catch (error) {
      if (valid()) onError(error);
      return false;
    }
  };
}
