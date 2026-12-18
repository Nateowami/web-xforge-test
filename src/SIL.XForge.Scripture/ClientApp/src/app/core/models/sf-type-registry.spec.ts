import { IndexeddbOfflineStore, OFFLINE_DB_VERSION } from 'xforge-common/indexeddb-offline-store';
import { UserDoc } from 'xforge-common/models/user-doc';
import { getOfflineDBSchema, OfflineDBSchema } from 'xforge-common/test-offline-db';
import { SF_TYPE_REGISTRY } from './sf-type-registry';

/**
 * The offline database schema (object stores and their indexes) created for the registered types, and the
 * OFFLINE_DB_VERSION it was recorded at. Existing offline databases are only upgraded to a new schema when
 * OFFLINE_DB_VERSION changes, so if the schema changes, increment OFFLINE_DB_VERSION and record the new schema and
 * version here.
 */
const RECORDED_VERSION = 9;
const RECORDED_SCHEMA: OfflineDBSchema = {
  audio: {},
  biblical_terms: {
    projectRef: 'data.projectRef',
    projectRef_references: ['data.projectRef', 'data.references']
  },
  edited_segments: {},
  note_threads: {
    projectRef: 'data.projectRef',
    projectRef_biblicalTermId: ['data.projectRef', 'data.biblicalTermId'],
    'projectRef_status_verseRef.bookNum_verseRef.chapterNum': [
      'data.projectRef',
      'data.status',
      'data.verseRef.bookNum',
      'data.verseRef.chapterNum'
    ]
  },
  questions: {
    projectRef: 'data.projectRef',
    'projectRef_isArchived_verseRef.bookNum_verseRef.chapterNum': [
      'data.projectRef',
      'data.isArchived',
      'data.verseRef.bookNum',
      'data.verseRef.chapterNum'
    ],
    'projectRef_verseRef.bookNum_verseRef.chapterNum': [
      'data.projectRef',
      'data.verseRef.bookNum',
      'data.verseRef.chapterNum'
    ]
  },
  sf_project_user_configs: {
    projectRef: 'data.projectRef'
  },
  sf_projects: {
    name: 'data.name',
    paratextId: 'data.paratextId',
    shortName: 'data.shortName',
    'translateConfig.draftConfig.draftingSources.projectRef':
      'data.translateConfig.draftConfig.draftingSources.projectRef',
    'translateConfig.draftConfig.trainingSources.projectRef':
      'data.translateConfig.draftConfig.trainingSources.projectRef',
    'translateConfig.source.projectRef': 'data.translateConfig.source.projectRef'
  },
  sf_projects_profile: {},
  text_audio: {
    projectRef: 'data.projectRef'
  },
  texts: {},
  'training-data': {},
  training_data: {
    projectRef: 'data.projectRef'
  },
  user_profiles: {},
  users: {
    email: 'data.email',
    paratextId: 'data.paratextId'
  }
};

describe('SF_TYPE_REGISTRY', () => {
  let store: IndexeddbOfflineStore;

  beforeEach(async () => {
    store = new IndexeddbOfflineStore(SF_TYPE_REGISTRY);
    await store.deleteDB();
  });

  afterEach(async () => {
    await store.deleteDB();
  });

  it('creates the offline database schema recorded for the current offline database version', async () => {
    await store.getAllIds(UserDoc.COLLECTION);

    expect(await getOfflineDBSchema())
      .withContext(
        'The offline database schema has changed. Increment OFFLINE_DB_VERSION in indexeddb-offline-store.ts so ' +
          'that existing offline databases are upgraded, then record the new schema and version in this spec.'
      )
      .toEqual(RECORDED_SCHEMA);
    expect(OFFLINE_DB_VERSION)
      .withContext('Record the offline database schema for the new offline database version in this spec.')
      .toEqual(RECORDED_VERSION);
  });
});
