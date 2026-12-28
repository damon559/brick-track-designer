// The wooden and plastic track's templates (templates.shared.ts); their measurements and joints: toytrack.test.ts.
import { describe } from 'vitest';
import { templatesBuild } from './templates.shared';

describe('templates: wooden and plastic track', { timeout: 600000 }, () => templatesBuild(['Wooden track (IKEA, BRIO)', 'Plastic train set track']));
