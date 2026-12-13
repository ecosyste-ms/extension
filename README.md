# ecosyste.ms for Firefox

Click the ecosyste.ms toolbar icon on a GitHub repository to see which packages it publishes. While browsing a gem on RubyGems, you can check activity in its source repository without leaving the page. The popup works across supported code hosts and package registries, including project pages on repos.ecosyste.ms and packages.ecosyste.ms.

| Tab | What's in the popup |
| --- | --- |
| Overview | Packages by registry, maintainers, funding links, downloads and counts of dependent packages and repositories |
| Activity | Recent releases, average time between releases, the top committer's share of commits and average time to close a pull request |
| Security | Advisories for the version shown, links to individual reports, patched releases and the repository's OpenSSF Scorecard rating |

On supported registries, open the page for the version you use to check whether an advisory affects it. A red dot on **Security** indicates a match. Expand **All versions** for the package's advisory history, including withdrawn reports.

## Privacy

When you visit a supported public project, the extension automatically sends its repository URL or its registry and package name to ecosyste.ms. If the project's visibility is unclear, you can choose **Look up once** to send those details. Version checks also send the package version to advisories.ecosyste.ms.

The extension caches summaries in Firefox so you can browse several pages of the same project without repeating the lookup. It doesn't run in private windows.

## Local development

Open `about:debugging#/runtime/this-firefox` in Firefox, click **Load Temporary Add-on** and select [extension/manifest.json](extension/manifest.json). Firefox removes the temporary extension when you restart the browser.

Run the tests with `node --test` from the project root. The extension uses the [MIT license](LICENSE).
