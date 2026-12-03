import { announceReady, createSpoofContext } from './context';
import { installAnimation } from './spoof/animation';
import { installEvents } from './spoof/events';
import { installFocus } from './spoof/focus';
import { installFullscreen } from './spoof/fullscreen';
import { installScreen } from './spoof/screen';
import { installStealth } from './spoof/stealth';
import { installVisibility } from './spoof/visibility';

const LOG_PREFIX = '[Fullscreen Spoofer]';
let bootstrapped = false;

function guard(label: string, install: () => void): void {
  try {
    install();
  } catch (error) {
    console.warn(`${LOG_PREFIX} failed to install ${label}`, error);
  }
}

function bootstrap(): void {
  if (bootstrapped) return;
  bootstrapped = true;

  guard('stealth', installStealth);

  const ctx = createSpoofContext();

  // Order matters: capture-friendly modules first, addEventListener last so
  // the bridge listener installed by createSpoofContext() is never filtered.
  guard('fullscreen', () => installFullscreen(ctx));
  guard('visibility', () => installVisibility(ctx));
  guard('focus', () => installFocus(ctx));
  guard('screen', () => installScreen(ctx));
  guard('animation', () => installAnimation(ctx));
  guard('events', () => installEvents(ctx));

  announceReady();
}

bootstrap();
