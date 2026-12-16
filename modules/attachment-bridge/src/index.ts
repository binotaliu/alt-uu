import AttachmentBridgeModule from './AttachmentBridgeModule';
import { createAttachmentBridge } from './createAttachmentBridge';

export * from './AttachmentBridge.types';
export {
  createAttachmentBridge,
  createDownloadId,
  type AttachmentBridge,
} from './createAttachmentBridge';
export {
  createAttachmentBridgeError,
  isAttachmentBridgeError,
  type AttachmentBridgeError,
} from './errors';

const attachmentBridge = createAttachmentBridge(AttachmentBridgeModule);

export const {
  setWebViewCookies,
  clearWebViewCookies,
  addDownloadProgressListener,
  addFoldChangeListener,
  startDownload,
  download,
  cancelDownload,
  previewFile,
  saveFile,
  printFile,
  readLegacyNativePhpAppKey,
  fileExists,
  captureVideoFrame,
  getCornerInsets,
  getReservedRegions,
  getHingeState,
} = attachmentBridge;

export default attachmentBridge;
