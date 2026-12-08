/**
 * diagnostics-provider.ts
 * Publishes nb-* template diagnostics (squiggles) for open HTML documents.
 * The checks themselves live in @nubond/language-core (template-diagnostics) — shared with
 * the Parcel validator plugin — this provider only schedules validation and
 * converts offset-based results into `vscode.Diagnostic`s.
 */

import * as vscode from 'vscode';
import { parseTemplateCached } from '../core/template-parser-cache';
import {
    computeTemplateDiagnostics,
    TemplateDiagnosticSeverity,
    DecoratorAnalyzer,
    logError,
} from '@nubond/language-core';
import { Constants } from '../constants';

export class nDiagnosticsProvider implements vscode.Disposable {
    private diagnosticCollection: vscode.DiagnosticCollection;
    private disposables: vscode.Disposable[] = [];
    private changeTimers = new Map<string, ReturnType<typeof setTimeout>>();
    static readonly DEBOUNCE_MS = 300;

    constructor(private analyzer: DecoratorAnalyzer) {
        this.diagnosticCollection = vscode.languages.createDiagnosticCollection(Constants.INTERNAL_NAME);
        this.disposables.push(this.diagnosticCollection);

        // Event listeners that VS Code invokes on doc lifecycle events. Each
        // wrap is mandatory: if a listener throws uncaught, VS Code disposes
        // the subscription silently — leaving us deaf to all subsequent
        // events of that kind for the rest of the session.
        this.disposables.push(
            vscode.workspace.onDidOpenTextDocument(doc => {
                try { this.validate(doc); } catch (err) { logError('diagnostics.onDidOpenTextDocument', err); }
            }),
            vscode.workspace.onDidChangeTextDocument(e => {
                try { this.scheduleValidation(e.document); } catch (err) { logError('diagnostics.onDidChangeTextDocument', err); }
            }),
            vscode.workspace.onDidCloseTextDocument(doc => {
                try { this.cancelPending(doc.uri.toString()); } catch (err) { logError('diagnostics.onDidCloseTextDocument.cancelPending', err); }
                try { this.diagnosticCollection.delete(doc.uri); } catch (err) { logError('diagnostics.onDidCloseTextDocument.delete', err); }
            })
        );

        // Validate all currently-open HTML documents. A throw on one
        // document must not prevent us validating the rest.
        for (const doc of vscode.workspace.textDocuments) {
            try { this.validate(doc); } catch (err) { logError('diagnostics.initialValidateAll', err); }
        }
    }

    private scheduleValidation(document: vscode.TextDocument): void {
        if (document.languageId !== 'html') return;
        const key = document.uri.toString();
        this.cancelPending(key);
        this.changeTimers.set(
            key,
            setTimeout(() => {
                this.changeTimers.delete(key);
                this.validate(document);
            }, nDiagnosticsProvider.DEBOUNCE_MS)
        );
    }

    private cancelPending(key: string): void {
        const existing = this.changeTimers.get(key);
        if (typeof(existing) !== 'undefined') {
            clearTimeout(existing);
            this.changeTimers.delete(key);
        }
    }

    validate(document: vscode.TextDocument): void {
        // Outer guard catches anything the inner block can't — config-read
        // failures, diagnosticCollection mutation errors, etc. Whatever
        // happens, this method must never propagate up to a VS Code listener.
        try {
            if (document.languageId !== 'html') return;

            const config = vscode.workspace.getConfiguration(Constants.INTERNAL_NAME);
            if (!config.get('diagnostics.enable', true)) {
                try { this.diagnosticCollection.delete(document.uri); } catch (err) {
                    logError('diagnostics.validate.deleteOnDisable', err);
                }
                return;
            }

            try {
                this.computeDiagnostics(document);
            } catch (err) {
                // A single broken file shouldn't wedge diagnostics for every
                // open document. Clear stale diagnostics so nothing misleading
                // is left behind, but log so the underlying bug is visible.
                logError(`diagnostics.computeDiagnostics(${document.uri.fsPath})`, err);
                try { this.diagnosticCollection.delete(document.uri); } catch (err2) {
                    logError('diagnostics.validate.deleteAfterFailure', err2);
                }
            }
        } catch (err) {
            logError(`diagnostics.validate(${document.uri?.fsPath ?? 'unknown'})`, err);
        }
    }

    private computeDiagnostics(document: vscode.TextDocument): void {
        const diagnostics = computeTemplateDiagnostics(parseTemplateCached(document), document.uri.fsPath, this.analyzer)
            .map(d => new vscode.Diagnostic(
                new vscode.Range(document.positionAt(d.start), document.positionAt(d.end)),
                d.message,
                // Error and Warning share the editor's warning squiggle — the
                // split only decides what fails a build (Parcel validator).
                d.severity === TemplateDiagnosticSeverity.Information
                    ? vscode.DiagnosticSeverity.Information
                    : vscode.DiagnosticSeverity.Warning
            ));

        this.diagnosticCollection.set(document.uri, diagnostics);
    }

    refresh(): void {
        for (const doc of vscode.workspace.textDocuments) {
            this.validate(doc);
        }
    }

    /**
     * Remove diagnostics (and any pending validation) for a file that no
     * longer exists. Called from the HTML file watcher's delete event —
     * refresh() only re-validates open documents and would leave deleted
     * files' squiggles in the Problems panel forever.
     */
    clearDocument(uri: vscode.Uri): void {
        try { this.cancelPending(uri.toString()); } catch (err) { logError('diagnostics.clearDocument.cancelPending', err); }
        try { this.diagnosticCollection.delete(uri); } catch (err) { logError('diagnostics.clearDocument.delete', err); }
    }

    dispose(): void {
        // Best-effort tear-down — keep going on individual failures so we
        // don't leak listeners on extension deactivate / restart.
        // clearTimeout failures are too noisy to log (timers may already be
        // expired); disposable failures are worth knowing about.
        for (const timer of this.changeTimers.values()) {
            try { clearTimeout(timer); } catch { /* benign */ }
        }
        this.changeTimers.clear();
        for (const d of this.disposables) {
            try { d.dispose(); } catch (err) {
                logError('diagnostics.dispose.disposable', err);
            }
        }
    }
}
