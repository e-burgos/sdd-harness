const key = (project: string): string => `sdd-studio.fix-author.v1:${project}`;

export function readFixAuthor(project: string): string {
  try {
    return window.localStorage.getItem(key(project)) ?? '';
  } catch {
    return '';
  }
}

export function writeFixAuthor(project: string, author: string): void {
  try {
    if (author) window.localStorage.setItem(key(project), author);
    else window.localStorage.removeItem(key(project));
  } catch {
    return;
  }
}
