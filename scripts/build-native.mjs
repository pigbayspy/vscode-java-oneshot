import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const native = path.join(root, 'native');
const mavenRepo = path.join(root, '.cache', 'm2');
const gradleHome = path.join(root, '.cache', 'gradle');
const jdtRepository = path.join(native, 'jdtls', 'org.eclipse.jdt.ls.repository', 'target', 'repository');
const isWindows = process.platform === 'win32';
const onlyArg = process.argv.find((arg) => arg.startsWith('--only='));
const selected = onlyArg
  ? onlyArg.slice('--only='.length).split(',').filter(Boolean)
  : ['jdtls', 'debug', 'test', 'maven', 'project', 'gradle-build-server', 'gradle-services', 'gradle-importer'];
const selectedSet = new Set(selected);

const localJdk = readdirSync(path.join(root, '.toolchain'), { withFileTypes: true })
  .find((entry) => entry.isDirectory() && entry.name.startsWith('jdk-25'));
const javaHome = process.env.JAVA_HOME ?? (localJdk && path.join(root, '.toolchain', localJdk.name));
if (!javaHome || !existsSync(path.join(javaHome, 'bin', isWindows ? 'java.exe' : 'java'))) {
  throw new Error('JDK 25 was not found. Set JAVA_HOME or install .toolchain/jdk-25*.');
}
const env = {
  ...process.env,
  JAVA_HOME: javaHome,
  PATH: `${path.join(javaHome, 'bin')}${path.delimiter}${process.env.PATH ?? ''}`,
  GRADLE_USER_HOME: gradleHome,
  MAVEN_OPTS: `${process.env.MAVEN_OPTS ?? ''} -Djdk.xml.maxGeneralEntitySizeLimit=0 -Djdk.xml.totalEntitySizeLimit=0 -DentityExpansionLimit=0`,
};

function run(command, args, cwd) {
  console.log(`\n> ${command} ${args.join(' ')} [${path.relative(root, cwd)}]`);
  const result = spawnSync(command, args, {
    cwd,
    env,
    stdio: 'inherit',
    shell: isWindows,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} exited with ${result.status ?? 1}`);
}

function maven(project, goals = ['clean', 'package']) {
  if (!project.endsWith('jdtls') && !existsSync(jdtRepository)) {
    throw new Error('Build jdtls first: the local p2 repository is missing.');
  }
  const cwd = path.join(native, project);
  run(isWindows ? 'mvnw.cmd' : './mvnw', [
    ...goals,
    '-DskipTests',
    '-Declipse.p2.mirrors=false',
    `-Dmaven.repo.local=${mavenRepo}`,
    `-Djdtls.repository=${pathToFileURL(jdtRepository).href}`,
  ], cwd);
}

function gradle(project, args) {
  const cwd = path.join(native, project);
  run(isWindows ? 'gradlew.bat' : './gradlew', args, cwd);
}

function ensure(directory) {
  mkdirSync(directory, { recursive: true });
  return directory;
}

function copyMatching(source, destination, predicate = () => true) {
  if (!existsSync(source)) throw new Error(`Missing build output: ${source}`);
  ensure(destination);
  const files = readdirSync(source, { withFileTypes: true })
    .filter((entry) => entry.isFile() && predicate(entry.name));
  if (files.length === 0) throw new Error(`No matching build outputs in ${source}`);
  for (const file of files) copyFileSync(path.join(source, file.name), path.join(destination, file.name));
  return files.map((file) => path.join(destination, file.name));
}

function server(moduleName) {
  return ensure(path.join(root, 'modules', moduleName, 'server'));
}

function extractJdtls() {
  const distro = path.join(native, 'jdtls', 'org.eclipse.jdt.ls.product', 'distro');
  const archives = readdirSync(distro).filter((file) => file.endsWith('.tar.gz'));
  if (archives.length !== 1) throw new Error(`Expected one JDT LS distribution, found ${archives.length}`);
  run('tar', ['-xzf', path.join(distro, archives[0]), '-C', server('language')], root);
  return path.join(distro, archives[0]);
}

function collectTestPlugin() {
  const base = path.join(native, 'test-plugin');
  const output = server('test');
  copyMatching(path.join(base, 'com.microsoft.java.test.plugin', 'target'), output,
    (file) => /^com\.microsoft\.java\.test\.plugin-.*\.jar$/.test(file));
  const runner = copyMatching(path.join(base, 'com.microsoft.java.test.runner', 'target'), output,
    (file) => file.endsWith('jar-with-dependencies.jar'))[0];
  const fixedRunner = path.join(output, 'com.microsoft.java.test.runner-jar-with-dependencies.jar');
  if (runner !== fixedRunner) copyFileSync(runner, fixedRunner);
  const prefixes = [
    'org.eclipse.jdt.junit', 'junit-', 'org.opentest4j_', 'org.apiguardian.api_',
    'org.jacoco.core_', 'org.objectweb.asm',
  ];
  copyMatching(path.join(base, 'com.microsoft.java.test.plugin.site', 'target', 'repository', 'plugins'), output,
    (file) => prefixes.some((prefix) => file.startsWith(prefix)));
  run(isWindows ? 'mvnw.cmd' : './mvnw', [
    '-B', '-N', 'org.apache.maven.plugins:maven-dependency-plugin:3.6.1:copy',
    '-Dartifact=org.jacoco:org.jacoco.agent:0.8.15:jar:runtime',
    `-DoutputDirectory=${output}`,
    '-Dmdep.stripVersion=true',
    `-Dmaven.repo.local=${mavenRepo}`,
  ], base);
  return fixedRunner;
}

function updateManifest() {
  const manifestPath = path.join(root, 'package.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const plugins = [];
  for (const moduleName of ['debug', 'test', 'maven', 'gradle', 'project']) {
    const directory = path.join(root, 'modules', moduleName, 'server');
    if (!existsSync(directory)) continue;
    const jars = readdirSync(directory).filter((file) =>
      file.endsWith('.jar')
      && !file.endsWith('jar-with-dependencies.jar')
      && file !== 'jacocoagent.jar',
    ).sort();
    plugins.push(...jars.map((file) => `modules/${moduleName}/server/${file}`));
  }
  manifest.contributes.javaExtensions = plugins;
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
}

function writeArtifactManifest(extraFiles) {
  const manifestPath = path.join(root, 'package.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const files = [
    ...extraFiles,
    ...manifest.contributes.javaExtensions.map((file) => path.join(root, file)),
    path.join(root, 'modules', 'test', 'server', 'jacocoagent.jar'),
  ].filter((file, index, all) => existsSync(file) && all.indexOf(file) === index);
  const artifacts = Object.fromEntries(files.sort().map((file) => [
    path.relative(root, file).replaceAll('\\', '/'),
    createHash('sha256').update(readFileSync(file)).digest('hex'),
  ]));
  writeFileSync(path.join(native, 'artifacts.json'), `${JSON.stringify({ schemaVersion: 1, artifacts }, null, 2)}\n`);
}

const extraFiles = [];
if (selectedSet.has('jdtls')) {
  maven('jdtls', ['-Pserver-distro', 'clean', 'package', '-DgenerateSourceRef=false', '-Declipse.jdt.ls.skipGradleChecksums']);
  extraFiles.push(extractJdtls());
}
if (selectedSet.has('debug')) {
  maven('java-debug');
  copyMatching(path.join(native, 'java-debug', 'com.microsoft.java.debug.plugin', 'target'), server('debug'),
    (file) => /^com\.microsoft\.java\.debug\.plugin-.*\.jar$/.test(file));
}
if (selectedSet.has('test')) {
  maven('test-plugin');
  extraFiles.push(collectTestPlugin());
}
if (selectedSet.has('maven')) {
  maven('maven-plugin');
  copyMatching(path.join(native, 'maven-plugin', 'com.microsoft.java.maven.plugin', 'target'), server('maven'),
    (file) => /^com\.microsoft\.java\.maven\.plugin-.*\.jar$/.test(file));
}
if (selectedSet.has('project')) {
  maven('project-plugin');
  copyMatching(path.join(native, 'project-plugin', 'com.microsoft.jdtls.ext.core', 'target'), server('project'),
    (file) => /^com\.microsoft\.jdtls\.ext\.core-.*\.jar$/.test(file));
}
if (selectedSet.has('gradle-build-server')) {
  gradle('gradle-build-server', ['build', '-x', 'test']);
  const libs = path.join(native, 'gradle-build-server', 'server', 'build', 'libs');
  const gradleServerLibs = ensure(path.join(native, 'gradle', 'gradle-server', 'build', 'libs'));
  cpSync(path.join(libs, 'runtime'), path.join(gradleServerLibs, 'runtime'), { recursive: true });
  copyFileSync(path.join(libs, 'server.jar'), path.join(gradleServerLibs, 'server.jar'));
  cpSync(path.join(libs, 'plugins'), path.join(server('gradle'), 'plugins'), { recursive: true });
}
if (selectedSet.has('gradle-services')) {
  gradle('gradle', [':gradle-server:assemble', ':gradle-language-server:build', '-x', 'test']);
  cpSync(path.join(native, 'gradle', 'extension', 'lib'), path.join(root, 'modules', 'gradle', 'lib'), { recursive: true });
}
if (selectedSet.has('gradle-importer')) {
  maven(path.join('gradle', 'extension', 'jdtls.ext'));
  copyMatching(path.join(native, 'gradle', 'extension', 'jdtls.ext', 'com.microsoft.gradle.bs.importer', 'target'), server('gradle'),
    (file) => /^com\.microsoft\.gradle\.bs\.importer-.*\.jar$/.test(file));
}
updateManifest();
writeArtifactManifest(extraFiles);
console.log('Native outputs collected and package.json javaExtensions updated.');
