import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';

/** Native haptics on Android via Capacitor; navigator.vibrate in a browser. */
export class Buzz {
  enabled = true;
  private readonly native = Capacitor.isNativePlatform();

  light(): void {
    if (!this.enabled) return;
    if (this.native) void Haptics.impact({ style: ImpactStyle.Light }).catch(() => undefined);
    else navigator.vibrate?.(8);
  }

  heavy(): void {
    if (!this.enabled) return;
    if (this.native) void Haptics.impact({ style: ImpactStyle.Heavy }).catch(() => undefined);
    else navigator.vibrate?.([30, 40, 30]);
  }

  success(): void {
    if (!this.enabled) return;
    if (this.native) void Haptics.notification({ type: NotificationType.Success }).catch(() => undefined);
    else navigator.vibrate?.([15, 60, 15]);
  }
}
