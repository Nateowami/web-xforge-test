import { ComponentType } from '@angular/cdk/portal';
import { Injectable, OnDestroy } from '@angular/core';
import { MatDialogConfig, MatDialogRef } from '@angular/material/dialog';
import { DialogService } from './dialog.service';
import { GenericDialogOptions, GenericDialogRef } from './generic-dialog/generic-dialog.component';

/**
 * A DialogService for a component to provide in place of DialogService. When the component is destroyed, it closes any
 * dialogs that the component and its descendants still have open. MatDialog's closeOnNavigation only reacts to browser
 * history events, so without this a dialog stays open over the page that router navigation takes the user to.
 */
@Injectable()
export class ScopedDialogService extends DialogService implements OnDestroy {
  private readonly openDialogRefs = new Set<MatDialogRef<unknown>>();

  override openMatDialog<T, D = any, R = any>(
    component: ComponentType<T>,
    config?: MatDialogConfig<D>
  ): MatDialogRef<T, R> {
    return this.track(super.openMatDialog<T, D, R>(component, config));
  }

  override openGenericDialog<T>(
    options: GenericDialogOptions<T>,
    dialogOptions?: { disableClose?: boolean }
  ): GenericDialogRef<T> {
    const genericDialogRef: GenericDialogRef<T> = super.openGenericDialog(options, dialogOptions);
    this.track(genericDialogRef.dialogRef);
    return genericDialogRef;
  }

  ngOnDestroy(): void {
    for (const dialogRef of this.openDialogRefs) {
      dialogRef.close();
    }
  }

  private track<T extends MatDialogRef<unknown>>(dialogRef: T): T {
    this.openDialogRefs.add(dialogRef);
    dialogRef.afterClosed().subscribe(() => this.openDialogRefs.delete(dialogRef));
    return dialogRef;
  }
}
