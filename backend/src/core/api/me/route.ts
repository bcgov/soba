import express from 'express';
import { validateRequest } from '../shared/validation';
import { getCurrentActor, getCurrentActorTenants, patchCurrentActor } from './controller';
import { PatchMeBodySchema } from './schema';

const router = express.Router();

router.get('/', getCurrentActor);
router.patch('/', validateRequest({ body: PatchMeBodySchema }), patchCurrentActor);
router.get('/tenants', getCurrentActorTenants);

export { router as meRouter };
