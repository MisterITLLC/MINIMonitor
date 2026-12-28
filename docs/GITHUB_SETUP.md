# Upload to GitHub

## Use GitHub Desktop (recommended on Windows)

1. Extract the source ZIP into its own folder, for example `C:\Projects\mini-monitor-android`. The extracted repository root must contain `settings.gradle`, `app/`, and the hidden `.github/` directory.
2. Do not copy your trip CSV files, device exports, signing keys, or existing Android Studio local settings into this repository.
3. Open GitHub Desktop, select **File > Add local repository**, browse to the extracted root and create the repository when prompted that the folder is not yet a Git repository. Alternatively select **File > New repository**, using the extracted folder as the repository location. Do not initialize a separate README in another folder.
4. Review the files, commit as `Initial MINI Monitor source`, and choose **Publish repository**. Name it `mini-monitor-android` (or whatever you prefer). Keep the repository **private** until you decide on a public license and review the project.
5. After publishing, open the repository's **Actions** tab and select **Android CI**. The first push runs the JavaScript regression tests, provisions the pinned Gradle version, generates the official verified wrapper, and attempts to build a debug APK. If organization settings restrict Actions, enable them only if authorized.
6. Once the workflow completes successfully, download the **mini-monitor-debug** artifact (ZIP containing `app-debug.apk`) or **gradle-wrapper-8.13** artifact. The latter contains the four official wrapper files; extract them into the repository root, retaining their folder structure. Commit them with GitHub Desktop if desired.

## Use Git from PowerShell instead

Create a new empty private repository on GitHub (do not initialize it with a README, .gitignore, or license), then run the following from your extracted source folder. Replace the URL with your own new repository URL.

```powershell
git init -b main
git add .
git status
git commit -m "Initial MINI Monitor source"
git remote add origin https://github.com/YOUR-USERNAME/mini-monitor-android.git
git push -u origin main
```

If a freshly generated wrapper is added from Windows, use `git update-index --chmod=+x gradlew` before committing it so the POSIX launch script is executable on Linux. If you download the wrapper artifact on Windows, do the same.

## Debug APK and signing caution

GitHub Actions uses an ephemeral debug signing key, which generally differs from the key that Android Studio used to install your existing app. Do not uninstall the existing application to overcome a signature conflict unless you have exported all its data. For ordinary updates to the phone, build/run from your established Android Studio project and signing identity.

A successful build verifies compilation, not Bluetooth operation, ECU support, or reliable operation in a real vehicle. Test the app while safely parked. No production signing key or license has been included.
