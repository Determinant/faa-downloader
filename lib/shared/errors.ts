export function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

export function errorCode(error: unknown) {
    if (typeof error !== 'object' || error === null || !('code' in error)) return;
    if (typeof error.code === 'string' || typeof error.code === 'number') return error.code;
}

export function hasErrorCode(error: unknown, ...codes: (string | number)[]): boolean {
    const code = errorCode(error);
    return code !== undefined && codes.includes(code);
}

export function commandFailure(command: string, args: string[], error: unknown): Error {
    const stderr = error instanceof Error && 'stderr' in error && error.stderr;
    const stdout = error instanceof Error && 'stdout' in error && error.stdout;
    const detail = String(stderr || stdout || errorMessage(error)).trim();
    return new Error(`${[command, ...args].join(' ')} failed${detail ? `: ${detail}` : ''}`, { cause: error });
}
