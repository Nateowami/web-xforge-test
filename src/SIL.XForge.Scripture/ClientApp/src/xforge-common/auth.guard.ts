import { Injectable } from '@angular/core';
import { ActivatedRouteSnapshot, RouterStateSnapshot } from '@angular/router';
import { from, Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { AuthService } from './auth.service';
import { LocationService } from './location.service';

/**
 * A route guard that can also be asked whether the user may see its page, without navigating or logging in. Every guard
 * class used in a route's canActivate implements this, so that the app can check access to a page outside of routing.
 */
export interface AccessGuard {
  allowTransition(projectId: string): Observable<boolean>;
}

@Injectable({
  providedIn: 'root'
})
export class AuthGuard implements AccessGuard {
  constructor(
    private readonly authService: AuthService,
    private readonly locationService: LocationService
  ) {}

  canActivate(route: ActivatedRouteSnapshot, _state: RouterStateSnapshot): Observable<boolean> {
    return this.allowTransition().pipe(
      tap(isLoggedIn => {
        if (!isLoggedIn) {
          const signUp = route.queryParams['sign-up'] === 'true';
          const locale: string = route.queryParams['locale'];
          void this.authService.logIn({
            returnUrl: this.locationService.pathname + this.locationService.search,
            signUp,
            locale
          });
        }
      })
    );
  }

  allowTransition(): Observable<boolean> {
    return from(this.authService.isLoggedIn);
  }
}
