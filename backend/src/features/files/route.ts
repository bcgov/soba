import express from 'express';
import { requireFeature } from '../../core/middleware/requireFeature';
import { Features } from '../../core/db/codes';
import { requireUploadAccess } from './uploadAccess';
import { uploadFileHandler, downloadFileHandler, deleteFileHandler } from './controller';
import { asyncHandler } from '../../core/api/shared/asyncHandler';

const router = express.Router();

// Gate the whole feature on the `soba.feature` files flag.
router.use(requireFeature(Features.files));

// Upload: authorize against the query's `submissionId` first; the handler checks Content-Length,
// takes a concurrency slot, and parses the multipart body itself so the slot stays held until the
// file is stored.
router.post('/', requireUploadAccess, asyncHandler(uploadFileHandler));

// Download / delete: authorized against the file's owning submission in the service. Wrapped in
// asyncHandler so an unexpected failure reaches the router's error handler instead of hanging.
router.get('/:id', asyncHandler(downloadFileHandler));
router.delete('/:id', asyncHandler(deleteFileHandler));

export { router as filesRouter };
