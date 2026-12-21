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

  /** The chapter the user last viewed in the given book in the Translate editor, if known. */
  lastChapterNum(bookNum: number): number | undefined {
    // Fall back to the current location, for users who have not opened the book since chapters were remembered per book
    return (
      this.data?.lastChapterNumByBook?.[bookNum] ??
      (this.data?.selectedBookNum === bookNum ? this.data.selectedChapterNum : undefined)
    );
  }
}
