import { Component } from '@angular/core';
import { MatDialog, MatDialogRef } from '@angular/material/dialog';
import { of, Subject } from 'rxjs';
import { anything, instance, mock, when } from 'ts-mockito';
import { I18nService } from './i18n.service';
import { ScopedDialogService } from './scoped-dialog.service';

@Component({ template: '' })
class TestDialogComponent {}

describe('ScopedDialogService', () => {
  it('closes the dialogs it opened that are still open when destroyed', () => {
    const env = new TestEnvironment();
    const openMatDialogRef = env.nextDialogRef();
    env.service.openMatDialog(TestDialogComponent);
    const closedMatDialogRef = env.nextDialogRef();
    env.service.openMatDialog(TestDialogComponent);
    closedMatDialogRef.close();
    const confirmDialogRef = env.nextDialogRef();
    void env.service.confirm('dialog.cancel', 'dialog.cancel');

    env.service.ngOnDestroy();

    expect(openMatDialogRef.close).toHaveBeenCalledTimes(1);
    expect(confirmDialogRef.close).toHaveBeenCalledTimes(1);
    // A dialog that was already closed is not closed again
    expect(closedMatDialogRef.close).toHaveBeenCalledTimes(1);
  });
});

class TestEnvironment {
  readonly mockedMatDialog = mock(MatDialog);
  readonly mockedI18nService = mock(I18nService);
  readonly service: ScopedDialogService;

  constructor() {
    when(this.mockedI18nService.direction).thenReturn('ltr');
    when(this.mockedI18nService.translate(anything(), anything())).thenReturn(of(''));
    this.service = new ScopedDialogService(instance(this.mockedI18nService), instance(this.mockedMatDialog));
  }

  /** Sets up the dialog ref that MatDialog returns for the next dialog opened. */
  nextDialogRef(): jasmine.SpyObj<MatDialogRef<unknown>> {
    const closed$ = new Subject<void>();
    const dialogRef = jasmine.createSpyObj<MatDialogRef<unknown>>('MatDialogRef', ['afterClosed', 'close']);
    dialogRef.afterClosed.and.returnValue(closed$);
    dialogRef.close.and.callFake(() => {
      closed$.next();
      closed$.complete();
    });
    when(this.mockedMatDialog.open(anything(), anything())).thenReturn(dialogRef);
    return dialogRef;
  }
}
