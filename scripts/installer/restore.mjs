import { RerError } from '@runeditrun/rer/errors';
import { PortabilityError } from '@runeditrun/rer/modules/portability';
import { fileRecords } from '@runeditrun/rer/modules/portability/files';
import { tombstone } from '@runeditrun/rer/modules/portability/journal';

// An archive opens with its manifest. The restore itself checks both files whole and names what is wrong with one.
async function manifest(path) {
 try { for await (const record of fileRecords(path)) return record; }
 catch (error) { if (!(error instanceof PortabilityError) && error.message !== 'archive_json') throw error; }
}

/**
 * Balm erases a client or staff member in the row and keeps the anonymous audit. The later backup's journal says that
 * this happened after the older backup, not to whom, so restoring the older one would bring the person back.
 */
async function refuseOlderThanErasure({ path, journal }) {
 if (!journal) return;
 const [older, later] = await Promise.all([manifest(path), manifest(journal)]);
 if (!older || !later || older.sourceIdentity !== later.sourceIdentity || older.epoch >= later.epoch) return;
 if (!later.journal.includes(await tombstone(later.sourceIdentity, 'rer_portability_state', { id: 1 }))) return;
 throw new RerError('restore_refused', 'Restore refused (erasure_epoch): records were erased or destroyed after the --input backup was made, and it would bring them back. Nothing was changed. Restore the backup given with --journal instead: rer import --input FILE.', 4);
}

/** The local export and import, where an import never brings an erased person back. */
export const keepErased = portability => ({ ...portability, async import(context) {
 await refuseOlderThanErasure(context);
 return portability.import(context);
} });
