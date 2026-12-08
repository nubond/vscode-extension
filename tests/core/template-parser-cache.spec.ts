import { parseTemplateCached, _clearTemplateCacheForTest } from '../../src/core/template-parser-cache';
import { createMockDocument } from '../helpers';
import { parseTemplate } from '@nubond/language-core';

// parseTemplate lives in @nubond/language-core; a spy on its re-exported
// binding cannot see the cache's calls, so the module is mocked with a
// call-through jest.fn instead (the real parser still runs).
jest.mock('@nubond/language-core', () => {
    const actual = jest.requireActual('@nubond/language-core');
    return { ...actual, parseTemplate: jest.fn(actual.parseTemplate) };
});

describe('parseTemplateCached', () => {
    it('returns the same parsed value for the same document version', () => {
        const doc = createMockDocument('<div nb-value="this.foo"></div>');
        const a = parseTemplateCached(doc);
        const b = parseTemplateCached(doc);
        expect(a).toBe(b);
    });

    it('_clearTemplateCacheForTest actually drops cached entries', () => {
        // Round 3 nit: the helper was a documented no-op (docCache was a
        // const that was never reassigned).
        const doc = createMockDocument('<div nb-value="this.foo"></div>');
        const a = parseTemplateCached(doc);
        _clearTemplateCacheForTest();
        const b = parseTemplateCached(doc);
        expect(b).not.toBe(a);
    });

    it('reparses when the document version changes', () => {
        const doc = createMockDocument('<div nb-value="this.foo"></div>');
        const a = parseTemplateCached(doc);
        // Simulate an edit by bumping version. NOTE: the mock doc returns a
        // fixed text from getText(), so we just bump the version field —
        // sufficient to assert the cache invalidates on version change.
        (doc as any).version = 2;
        const b = parseTemplateCached(doc);
        expect(a).not.toBe(b);
    });

    it('parses each unique document independently', () => {
        const docA = createMockDocument('<div nb-value="this.a"></div>', '/a.html');
        const docB = createMockDocument('<div nb-value="this.b"></div>', '/b.html');
        const a = parseTemplateCached(docA);
        const b = parseTemplateCached(docB);
        expect(a).not.toBe(b);
        expect(a.allBindings[0].expression).toBe('this.a');
        expect(b.allBindings[0].expression).toBe('this.b');
    });

    it('calls parseTemplate exactly once for repeated reads at the same version', () => {
        const parse = parseTemplate as jest.MockedFunction<typeof parseTemplate>;
        const before = parse.mock.calls.length;
        const doc = createMockDocument('<div nb-value="this.foo"></div>', '/once.html');
        parseTemplateCached(doc);
        parseTemplateCached(doc);
        parseTemplateCached(doc);
        const callsForThisDoc = parse.mock.calls.length - before;
        expect(callsForThisDoc).toBe(1);
    });
});
