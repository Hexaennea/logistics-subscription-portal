const {join} = require('path');

/**
 * @type {import("puppeteer").Configuration}
 */
module.exports = {
  // Changes the cache location for Puppeteer so Chrome is installed in the workspace directory.
  // This is required for Google Cloud Functions / Cloud Run Buildpacks deployments.
  cacheDirectory: join(__dirname, '.cache', 'puppeteer'),
};
