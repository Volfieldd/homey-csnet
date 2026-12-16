/**
 * Minimal cookie jar for one site (CSNet Manager): keeps name=value pairs from Set-Cookie
 * headers and sends them back. Attributes (path, expiry...) are not needed for this site:
 * the session ends with a new login anyway.
 */
export class CookieJar {

  private readonly cookies = new Map<string, string>();

  /** Store the cookies of a response. A cookie set to an empty value or already expired is removed. */
  store(headers: Headers): void {
    for (const line of headers.getSetCookie()) {
      const [pair = '', ...attributes] = line.split(';');
      const separator = pair.indexOf('=');
      if (separator <= 0) continue;
      const name = pair.slice(0, separator).trim();
      const value = pair.slice(separator + 1).trim();
      const expired = attributes.some((attribute) => {
        const equals = attribute.indexOf('=');
        if (equals < 0) return false;
        const key = attribute.slice(0, equals).trim().toLowerCase();
        const val = attribute.slice(equals + 1).trim();
        if (key === 'max-age') return Number(val) <= 0;
        if (key === 'expires') return Date.parse(val) < Date.now();
        return false;
      });
      if (expired || value === '') {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, value);
      }
    }
  }

  get(name: string): string | undefined {
    return this.cookies.get(name);
  }

  set(name: string, value: string): void {
    this.cookies.set(name, value);
  }

  clear(): void {
    this.cookies.clear();
  }

  /** Value for a Cookie request header, or undefined when the jar is empty. */
  header(): string | undefined {
    if (this.cookies.size === 0) return undefined;
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
  }

}
