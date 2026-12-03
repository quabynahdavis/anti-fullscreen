const ICON_SIZES = [16, 32, 48, 128];

/**
 * Build an MV3 manifest for one browser target. Chrome and Firefox differ only
 * in their background declaration and browser-specific version metadata.
 *
 * @param {'chrome' | 'firefox'} browser
 * @param {{ version: string; description: string }} pkg
 */
export function createManifest(browser, pkg) {
  if (browser !== 'chrome' && browser !== 'firefox') {
    throw new Error(`Unsupported browser target: ${browser}`);
  }

  const icons = Object.fromEntries(
    ICON_SIZES.map((size) => [String(size), `icons/icon${size}.png`]),
  );

  const manifest = {
    manifest_version: 3,
    name: 'Fullscreen Spoofer',
    version: pkg.version,
    description: pkg.description,
    permissions: ['storage'],
    host_permissions: ['<all_urls>'],
    action: {
      default_title: 'Fullscreen Spoofer',
      default_popup: 'popup/index.html',
      default_icon: icons,
    },
    icons,
    content_scripts: [
      {
        matches: ['<all_urls>'],
        js: ['content/isolated.js'],
        run_at: 'document_start',
        world: 'ISOLATED',
      },
      {
        matches: ['<all_urls>'],
        js: ['content/main.js'],
        run_at: 'document_start',
        world: 'MAIN',
      },
    ],
    commands: {
      _execute_action: {
        suggested_key: { default: 'Alt+Shift+F' },
        description: 'Open the Fullscreen Spoofer popup',
      },
    },
  };

  if (browser === 'chrome') {
    manifest.minimum_chrome_version = '111';
    manifest.background = { service_worker: 'background.js' };
  } else {
    manifest.background = { scripts: ['background.js'] };
    manifest.browser_specific_settings = {
      gecko: {
        id: 'fullscreen-spoofer@local',
        strict_min_version: '128.0',
        data_collection_permissions: {
          required: ['none'],
        },
      },
    };
  }

  return manifest;
}
