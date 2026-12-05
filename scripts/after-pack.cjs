const path = require('node:path');
const { signAsync } = require('@electron/osx-sign');

module.exports = async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return;
  if (process.env.CSC_LINK || process.env.CSC_NAME) return;

  const appPath = path.join(
    context.appOutDir,
    `${context.packager.appInfo.productFilename}.app`,
  );

  // A distributable build must use Developer ID + notarization. For local and
  // CI smoke builds, sign the complete bundle ad-hoc so its sealed resources
  // and nested helpers can still be verified consistently.
  await signAsync({
    app: appPath,
    identity: '-',
    identityValidation: false,
    preAutoEntitlements: false,
    preEmbedProvisioningProfile: false,
    optionsForFile: () => ({
      hardenedRuntime: false,
      timestamp: 'none',
    }),
  });
};
