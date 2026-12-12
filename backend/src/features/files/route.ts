import express from 'express';
import { requireFeature } from '../../core/middleware/requireFeature';
import { Features } from '../../core/db/codes';
import { requireUploadAccess } from './uploadAccess';
import { requireDeclaredLength } from './uploadBody';
import { uploadFileHandler, downloadFileHandler, deleteFileHandler } from './controller';
import { asyncHandler } from '../../core/api/shared/asyncHandler';

const router = express.Router();

// Gate the whole feature on the `soba.feature` files flag.
router.use(requireFeature(Features.files));

// Upload: refuse a body with no Content-Length, then authorize against the query's `submissionId`;
// the handler checks the length, takes a concurrency slot, and parses the multipart body into temp
// storage itself, so the slot stays held until the file is stored and its temp copy removed.
router.post('/', requireDeclaredLength, requireUploadAccess, asyncHandler(uploadFileHandler));

// Download / delete: authorized against the file's owning submission in the service. Wrapped in
// asyncHandler so an unexpected failure reaches the router's error handler instead of hanging.
router.get('/:id', asyncHandler(downloadFileHandler));
router.delete('/:id', asyncHandler(deleteFileHandler));

export { router as filesRouter };
