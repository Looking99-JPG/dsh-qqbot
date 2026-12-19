import { join } from 'node:path';
import { homedir } from 'node:os';

export const MEDIA_ROOT = join(homedir(), '.dsh-qqbot', 'media');

export default MEDIA_ROOT;
