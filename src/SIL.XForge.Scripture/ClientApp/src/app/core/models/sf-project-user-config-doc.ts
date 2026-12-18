import { EditorTabPersistData } from 'realtime-server/lib/esm/scriptureforge/models/editor-tab-persist-data';
import {
  SFProjectUserConfig,
  SF_PROJECT_USER_CONFIGS_COLLECTION,
  SF_PROJECT_USER_CONFIG_INDEX_PATHS
} from 'realtime-server/lib/esm/scriptureforge/models/sf-project-user-config';
import { ProjectDataDoc } from 'xforge-common/models/project-data-doc';

export class SFProjectUserConfigDoc extends ProjectDataDoc<SFProjectUserConfig> {
  static readonly COLLECTION = SF_PROJECT_USER_CONFIGS_COLLECTION;
  static readonly INDEX_PATHS = SF_PROJECT_USER_CONFIG_INDEX_PATHS;

  async updateEditorOpenTabs(tabs: EditorTabPersistData[]): Promise<void> {
    if (this.data == null) {
      return;
    }

    await this.submitJson0Op(op => {
      op.set(puc => puc.editorTabsOpen, tabs);
    });
  }

  /** The chapter the user last viewed in the given book in the Translate editor, if any. */
  lastChapterNum(bookNum: number): number | undefined {
    return this.data?.lastChapterNumByBook?.[bookNum];
  }

  async setLastChapterNum(bookNum: number, chapterNum: number): Promise<void> {
    if (this.data == null || this.lastChapterNum(bookNum) === chapterNum) {
      return;
    }

    await this.submitJson0Op(op => {
      if (this.data?.lastChapterNumByBook == null) {
        // If two devices both create the map at once, json0 keeps only one of them and the other book's entry is lost.
        // That costs at most one remembered chapter, so it is not worth a migration to create the map up front.
        op.set(puc => puc.lastChapterNumByBook!, { [bookNum]: chapterNum });
      } else {
        // Once the map exists, set only this book's entry, so another device recording a different book is not
        // overwritten. The key must be a string: ShareDB op validation only matches string path items against the
        // schema's patternProperties.
        op.pathSet(['lastChapterNumByBook', String(bookNum)], chapterNum);
      }
    });
  }
}
