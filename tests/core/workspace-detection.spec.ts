import * as vscode from 'vscode';
import { packageJsonDependsOnNubond, isNubondLanguageServiceEnabled } from '../../src/core/workspace-detection';

// Spy on the live CJS module object (matches extension.spec.ts) — spying on the
// `import * as fs` namespace fails with "Cannot redefine property".
const fs = require('fs');

function setWorkspaceFolders(paths: string[]): void {
    (vscode.workspace as any).workspaceFolders = paths.map((p, index) => ({
        uri: vscode.Uri.file(p),
        name: p,
        index,
    }));
}

describe('workspace-detection', () => {
    describe('packageJsonDependsOnNubond (pure)', () => {
        it('returns false for non-object input', () => {
            expect(packageJsonDependsOnNubond(undefined)).toBe(false);
            expect(packageJsonDependsOnNubond(null)).toBe(false);
            expect(packageJsonDependsOnNubond('nubond')).toBe(false);
            expect(packageJsonDependsOnNubond(42)).toBe(false);
        });

        it('finds nubond in every dependency field', () => {
            expect(packageJsonDependsOnNubond({ dependencies: { nubond: '^1.0.6' } })).toBe(true);
            expect(packageJsonDependsOnNubond({ devDependencies: { nubond: '^1.0.6' } })).toBe(true);
            expect(packageJsonDependsOnNubond({ peerDependencies: { nubond: '^1.0.6' } })).toBe(true);
            expect(packageJsonDependsOnNubond({ optionalDependencies: { nubond: '^1.0.6' } })).toBe(true);
        });

        it('ignores other packages, scoped satellites and non-dependency fields', () => {
            expect(packageJsonDependsOnNubond({ dependencies: { lodash: '^4.0.0' } })).toBe(false);
            expect(packageJsonDependsOnNubond({ devDependencies: { '@nubond/parcel-validator-template': '^1.0.0' } })).toBe(false);
            expect(packageJsonDependsOnNubond({ bundleDependencies: ['nubond'] })).toBe(false);
            expect(packageJsonDependsOnNubond({ name: 'nubond' })).toBe(false);
        });

        it('ignores a top-level nubond config block', () => {
            // Config for other tools (interpolation, template validator) is not a dependency.
            expect(packageJsonDependsOnNubond({ nubond: { compliantWithW3CInterpolation: true } })).toBe(false);
            expect(packageJsonDependsOnNubond({ nubond: '1.0.0' })).toBe(false);
            expect(packageJsonDependsOnNubond({ nubond: {}, dependencies: { nubond: '^1.0.6' } })).toBe(true);
        });

        it('ignores malformed dependency fields and inherited keys', () => {
            expect(packageJsonDependsOnNubond({ dependencies: 'nubond' })).toBe(false);
            expect(packageJsonDependsOnNubond({ dependencies: null })).toBe(false);
            expect(packageJsonDependsOnNubond({ dependencies: Object.create({ nubond: '1.0.0' }) })).toBe(false);
        });
    });

    describe('isNubondLanguageServiceEnabled', () => {
        let existsSpy: jest.SpyInstance;
        let readSpy: jest.SpyInstance;

        beforeEach(() => {
            existsSpy = jest.spyOn(fs, 'existsSync').mockReturnValue(true);
            readSpy = jest.spyOn(fs, 'readFileSync');
            (vscode.workspace as any).workspaceFolders = undefined;
        });

        afterEach(() => {
            existsSpy.mockRestore();
            readSpy.mockRestore();
            (vscode.workspace as any).workspaceFolders = undefined;
        });

        it('returns false when there are no workspace folders', () => {
            (vscode.workspace as any).workspaceFolders = undefined;
            expect(isNubondLanguageServiceEnabled()).toBe(false);

            setWorkspaceFolders([]);
            expect(isNubondLanguageServiceEnabled()).toBe(false);
        });

        it('returns true when a folder package.json depends on nubond', () => {
            setWorkspaceFolders(['/project']);
            readSpy.mockReturnValue(JSON.stringify({ dependencies: { nubond: '^1.0.6' } }));
            expect(isNubondLanguageServiceEnabled()).toBe(true);
        });

        it('returns false when the folder package.json does not depend on nubond', () => {
            setWorkspaceFolders(['/project']);
            readSpy.mockReturnValue(JSON.stringify({ dependencies: { lodash: '^4.0.0' } }));
            expect(isNubondLanguageServiceEnabled()).toBe(false);
        });

        it('returns false for a nubond config block without the dependency', () => {
            setWorkspaceFolders(['/project']);
            readSpy.mockReturnValue(JSON.stringify({ nubond: { compliantWithW3CInterpolation: true } }));
            expect(isNubondLanguageServiceEnabled()).toBe(false);
        });

        it('skips folders whose package.json does not exist', () => {
            setWorkspaceFolders(['/project']);
            existsSpy.mockReturnValue(false);
            expect(isNubondLanguageServiceEnabled()).toBe(false);
            expect(readSpy).not.toHaveBeenCalled();
        });

        it('does not throw on a malformed package.json and treats it as not enabled', () => {
            setWorkspaceFolders(['/project']);
            readSpy.mockReturnValue('{ this is not json');
            expect(() => isNubondLanguageServiceEnabled()).not.toThrow();
            expect(isNubondLanguageServiceEnabled()).toBe(false);
        });

        it('returns true if any folder in a multi-root workspace depends on nubond', () => {
            setWorkspaceFolders(['/no', '/yes']);
            readSpy.mockImplementation((p: any) => {
                const sp = String(p).replace(/\\/g, '/');
                return sp.includes('/yes/')
                    ? JSON.stringify({ devDependencies: { nubond: '^1.0.6' } })
                    : JSON.stringify({ name: 'plain' });
            });
            expect(isNubondLanguageServiceEnabled()).toBe(true);
        });

        it('keeps scanning past a malformed manifest in a multi-root workspace', () => {
            setWorkspaceFolders(['/bad', '/yes']);
            readSpy.mockImplementation((p: any) => {
                const sp = String(p).replace(/\\/g, '/');
                return sp.includes('/yes/')
                    ? JSON.stringify({ dependencies: { nubond: '^1.0.6' } })
                    : '{ broken';
            });
            expect(isNubondLanguageServiceEnabled()).toBe(true);
        });
    });
});
