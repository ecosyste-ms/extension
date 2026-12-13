# ecosyste.ms for Firefox

Open a repository or package page and click the ecosyste.ms toolbar icon. On GitHub you can see which packages a repository publishes. On a registry like RubyGems you can see who maintains a package, how many projects depend on it and when someone last pushed to its repository.

The extension sends public repository URLs and package names to ecosyste.ms and caches summaries for 15 minutes. If the project is private or its visibility is unclear, select **Look up once** to share its name with ecosyste.ms.

To try it locally, open `about:debugging#/runtime/this-firefox` in Firefox, click **Load Temporary Add-on** and select [extension/manifest.json](extension/manifest.json). Firefox removes the temporary extension when you restart the browser.

Run the tests with `node --test` from the project root. The extension uses the [MIT license](LICENSE).
