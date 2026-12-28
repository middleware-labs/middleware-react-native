/**
 * Podfile edits made by the Expo config plugin, kept apart from
 * @expo/config-plugins so they can be tested on plain strings.
 */

const SPECS_SOURCE = 'https://github.com/middleware-labs/cocoapods-specs.git';
const CDN_SOURCE = 'https://cdn.cocoapods.org/';
const MARKER = '# @middleware.io/middleware-react-native:';

/** Compares dotted version strings without pulling in semver. */
function isVersionBelow(current, minimum) {
  const a = String(current)
    .split('.')
    .map((n) => parseInt(n, 10) || 0);
  const b = String(minimum)
    .split('.')
    .map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] || 0;
    const y = b[i] || 0;
    if (x !== y) {
      return x < y;
    }
  }
  return false;
}

/**
 * New MiddlewareRum versions are published only to Middleware's specs repo:
 * CocoaPods trunk stopped taking new pods on 2026-12-02. Naming any `source`
 * turns off CocoaPods' implicit trunk source, so the CDN is added too unless
 * the Podfile already names its own sources.
 */
function addCocoapodsSpecsSource(contents) {
  if (contents.includes(SPECS_SOURCE)) {
    return contents;
  }
  const hasSources = /^\s*source\s+['"]/m.test(contents);
  const lines = [
    `${MARKER} new MiddlewareRum versions are published only here`,
    `source '${SPECS_SOURCE}'`,
  ];
  if (!hasSources) {
    lines.push(`source '${CDN_SOURCE}'`);
  }
  return `${lines.join('\n')}\n${contents}`;
}

/**
 * The deployment target to write to Podfile.properties.json, or undefined to
 * leave it alone. When none is set, Expo's Podfile falls back to its own
 * default (15.1 on SDK 52 and later), which is above MiddlewareRum's 13.0;
 * writing ours there would lower it below what Expo's own pods need.
 */
function nextDeploymentTarget(current, minimum) {
  if (current && isVersionBelow(current, minimum)) {
    return minimum;
  }
  return undefined;
}

module.exports = {
  SPECS_SOURCE,
  CDN_SOURCE,
  isVersionBelow,
  addCocoapodsSpecsSource,
  nextDeploymentTarget,
};
