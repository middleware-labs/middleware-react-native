const {
  SPECS_SOURCE,
  CDN_SOURCE,
  addCocoapodsSpecsSource,
  addReachabilityModularHeaders,
  nextDeploymentTarget,
} = require('../podfile');

// The parts of the Podfile `expo prebuild` generates (SDK 53) that the plugin reads.
const EXPO_PODFILE = `require File.join(File.dirname(\`node --print "require.resolve('expo/package.json')"\`), "scripts/autolinking")
require 'json'
podfile_properties = JSON.parse(File.read(File.join(__dir__, 'Podfile.properties.json'))) rescue {}

platform :ios, podfile_properties['ios.deploymentTarget'] || '15.1'

target 'example' do
  use_expo_modules!

  config = use_native_modules!(config_command)

  use_frameworks! :linkage => podfile_properties['ios.useFrameworks'].to_sym if podfile_properties['ios.useFrameworks']
  use_frameworks! :linkage => ENV['USE_FRAMEWORKS'].to_sym if ENV['USE_FRAMEWORKS']
end
`;

describe('addCocoapodsSpecsSource', () => {
  it("adds Middleware's specs repo and the CocoaPods CDN to a Podfile with no sources", () => {
    const out = addCocoapodsSpecsSource(EXPO_PODFILE);
    expect(out).toContain(`source '${SPECS_SOURCE}'`);
    expect(out).toContain(`source '${CDN_SOURCE}'`);
    expect(out.endsWith(EXPO_PODFILE)).toBe(true);
  });

  it('adds only the specs repo when the Podfile already names its sources', () => {
    const podfile = `source 'https://example.com/private-specs.git'\n${EXPO_PODFILE}`;
    const out = addCocoapodsSpecsSource(podfile);
    expect(out).toContain(`source '${SPECS_SOURCE}'`);
    expect(out).not.toContain(CDN_SOURCE);
  });

  it('runs once', () => {
    const once = addCocoapodsSpecsSource(EXPO_PODFILE);
    expect(addCocoapodsSpecsSource(once)).toBe(once);
  });
});

describe('addReachabilityModularHeaders', () => {
  it("adds the pod to Expo's Podfile, whose use_frameworks! lines are conditional", () => {
    const out = addReachabilityModularHeaders(EXPO_PODFILE);
    expect(out).toContain(
      "pod 'Reachability', :modular_headers => true\n  use_expo_modules!"
    );
  });

  it('skips a Podfile that always uses frameworks', () => {
    const podfile = EXPO_PODFILE.replace(
      '  use_expo_modules!',
      '  use_frameworks!\n  use_expo_modules!'
    );
    expect(addReachabilityModularHeaders(podfile)).toBe(podfile);
  });

  it('runs once', () => {
    const once = addReachabilityModularHeaders(EXPO_PODFILE);
    expect(addReachabilityModularHeaders(once)).toBe(once);
  });
});

describe('nextDeploymentTarget', () => {
  it("leaves an unset target to Expo's own default", () => {
    expect(nextDeploymentTarget(undefined, '13.0')).toBeUndefined();
  });

  it('raises a pinned target below the minimum', () => {
    expect(nextDeploymentTarget('12.4', '13.0')).toBe('13.0');
  });

  it('keeps a pinned target at or above the minimum', () => {
    expect(nextDeploymentTarget('15.1', '13.0')).toBeUndefined();
    expect(nextDeploymentTarget('13.0', '13.0')).toBeUndefined();
  });
});
