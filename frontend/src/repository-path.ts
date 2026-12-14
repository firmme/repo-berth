// Display only; a backslash can be a literal character in a POSIX path.
export function displayRepositoryPath(path: string) {
  return /^(?:[A-Za-z]:[\\/]|\\\\)/.test(path)
    ? path.replaceAll("\\", "/")
    : path;
}
