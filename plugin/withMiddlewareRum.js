/**
 * Expo config plugin for @middleware.io/middleware-react-native.
 *
 * The SDK pulls in two native SDKs (io.github.middleware-labs:android-sdk and
 * the MiddlewareRum CocoaPod) whose build requirements can't be expressed from
 * a managed Expo project. This plugin applies them during `expo prebuild` so
 * `npx expo run:android` / `run:ios` and EAS Build work without hand-editing
 * the generated native projects.
 *
 * Usage (app.json / app.config.js):
 *
 *   { "expo": { "plugins": ["@middleware.io/middleware-react-native"] } }
 *
 * Options (all optional):
 *   kotlinVersion        - min Kotlin Gradle Plugin version   (default 2.0.21)
 *   compileSdkVersion    - min Android compileSdk             (default 35)
 *   iosDeploymentTarget  - min iOS deployment target          (default 13.0)
 *   jetifierIgnorelist   - add android.jetifier.ignorelist    (default true)
 *   reachabilityModularHeaders - Podfile `pod 'Reachability', :modular_headers => true`
 *                          unless the Podfile always uses frameworks (default true)
 *   cocoapodsSpecsSource - add Middleware's CocoaPods specs repo as a Podfile
 *                          source, where new MiddlewareRum versions are
 *                          published (default true)
 */

const {
  createRunOncePlugin,
  withGradleProperties,
  withProjectBuildGradle,
  withPodfile,
  withPodfileProperties,
} = require('@expo/config-plugins');
const {
  isVersionBelow,
  addCocoapodsSpecsSource,
  addReachabilityModularHeaders,
  nextDeploymentTarget,
} = require('./podfile');

const DEFAULTS = {
  kotlinVersion: '2.0.21',
  compileSdkVersion: 35,
  iosDeploymentTarget: '13.0',
  jetifierIgnorelist: true,
  reachabilityModularHeaders: true,
  cocoapodsSpecsSource: true,
};

function setGradleProperty(properties, key, value) {
  const existing = properties.find(
    (item) => item.type === 'property' && item.key === key
  );
  if (existing) {
    existing.value = value;
    return properties;
  }
  properties.push({ type: 'property', key, value });
  return properties;
}

/**
 * `android-sdk` 3.x ships a Jetifier-hostile jackson-core; without this the
 * Android build fails at the jetifier transform step.
 * Also raises compileSdk, which the library's build.gradle reads from
 * `rootProject.ext`.
 */
const withMiddlewareGradleProperties = (config, opts) =>
  withGradleProperties(config, (cfg) => {
    if (opts.jetifierIgnorelist) {
      const key = 'android.jetifier.ignorelist';
      const existing = cfg.modResults.find(
        (item) => item.type === 'property' && item.key === key
      );
      if (!existing) {
        setGradleProperty(cfg.modResults, key, 'jackson-core');
      } else if (!existing.value.split(',').includes('jackson-core')) {
        existing.value = `${existing.value},jackson-core`;
      }
    }

    // Only raise an explicitly pinned compileSdk. When the property is absent
    // the value comes from the Expo template's own default in
    // android/build.gradle (36 on SDK 54), which already clears our floor —
    // writing ours would be a downgrade and would break RN 0.81 itself.
    const compileSdk = cfg.modResults.find(
      (item) =>
        item.type === 'property' && item.key === 'android.compileSdkVersion'
    );
    if (
      compileSdk &&
      isVersionBelow(compileSdk.value, String(opts.compileSdkVersion))
    ) {
      compileSdk.value = String(opts.compileSdkVersion);
    }
    return cfg;
  });

/** android-sdk 3.x is built with Kotlin 2.0.21; older KGP fails to read its metadata. */
const withMiddlewareKotlinVersion = (config, opts) =>
  withProjectBuildGradle(config, (cfg) => {
    if (cfg.modResults.language !== 'groovy') {
      return cfg;
    }
    const contents = cfg.modResults.contents;
    const match = contents.match(
      /kotlinVersion\s*=\s*findProperty\(['"][^'"]*['"]\)\s*\?:\s*['"]([\d.]+)['"]/
    );

    if (match) {
      if (isVersionBelow(match[1], opts.kotlinVersion)) {
        cfg.modResults.contents = contents.replace(
          match[0],
          match[0].replace(match[1], opts.kotlinVersion)
        );
      }
      return cfg;
    }

    const simple = contents.match(/kotlinVersion\s*=\s*['"]([\d.]+)['"]/);
    if (simple && isVersionBelow(simple[1], opts.kotlinVersion)) {
      cfg.modResults.contents = contents.replace(
        simple[0],
        `kotlinVersion = '${opts.kotlinVersion}'`
      );
    }
    return cfg;
  });

/**
 * The MiddlewareRum pod needs iOS >= 13.0. Only an explicitly pinned, lower
 * target is raised: see nextDeploymentTarget.
 */
const withMiddlewareDeploymentTarget = (config, opts) =>
  withPodfileProperties(config, (cfg) => {
    const next = nextDeploymentTarget(
      cfg.modResults['ios.deploymentTarget'],
      opts.iosDeploymentTarget
    );
    if (next) {
      cfg.modResults['ios.deploymentTarget'] = next;
    }
    return cfg;
  });

/** Without Middleware's specs repo, `pod install` can't find current MiddlewareRum versions. */
const withMiddlewareCocoapodsSpecs = (config, opts) =>
  withPodfile(config, (cfg) => {
    if (opts.cocoapodsSpecsSource) {
      cfg.modResults.contents = addCocoapodsSpecsSource(
        cfg.modResults.contents
      );
    }
    return cfg;
  });

/** See addReachabilityModularHeaders. */
const withMiddlewareReachability = (config, opts) =>
  withPodfile(config, (cfg) => {
    if (opts.reachabilityModularHeaders) {
      cfg.modResults.contents = addReachabilityModularHeaders(
        cfg.modResults.contents
      );
    }
    return cfg;
  });

const withMiddlewareRum = (config, options = {}) => {
  const opts = { ...DEFAULTS, ...options };
  config = withMiddlewareGradleProperties(config, opts);
  config = withMiddlewareKotlinVersion(config, opts);
  config = withMiddlewareDeploymentTarget(config, opts);
  config = withMiddlewareReachability(config, opts);
  config = withMiddlewareCocoapodsSpecs(config, opts);
  return config;
};

const pkg = require('../package.json');

module.exports = createRunOncePlugin(withMiddlewareRum, pkg.name, pkg.version);
