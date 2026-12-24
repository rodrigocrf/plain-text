import { describe, expect, it } from 'vitest';
import {
  evaluateFieldEligibility,
  isSensitiveOrBlockedField,
  type FieldDescriptor,
} from '@/core/security/sensitive-field';

function buildDescriptor(overrides: Partial<FieldDescriptor> = {}): FieldDescriptor {
  return {
    tagName: 'textarea',
    inputType: null,
    isContentEditable: false,
    contentEditableAttr: null,
    disabled: false,
    readOnly: false,
    ariaReadOnly: false,
    isVisible: true,
    spellcheck: null,
    autocomplete: null,
    hasOptOutAttribute: false,
    isInsideCodeEditor: false,
    isInsideCanvasEditor: false,
    inspectableAttributes: ['mensagem', 'Digite sua mensagem'],
    pageProtocol: 'https:',
    pageHostname: 'app.exemplo.com.br',
    ...overrides,
  };
}

describe('evaluateFieldEligibility', () => {
  it('permite textarea, input text/search/sem type e contenteditable em HTTPS', () => {
    expect(evaluateFieldEligibility(buildDescriptor({ tagName: 'textarea' }))).toEqual({
      allowed: true,
    });
    expect(
      evaluateFieldEligibility(buildDescriptor({ tagName: 'input', inputType: 'text' }))
    ).toEqual({ allowed: true });
    expect(
      evaluateFieldEligibility(buildDescriptor({ tagName: 'input', inputType: null }))
    ).toEqual({ allowed: true });
    expect(
      evaluateFieldEligibility(buildDescriptor({ tagName: 'input', inputType: 'search' }))
    ).toEqual({ allowed: true });
    expect(
      evaluateFieldEligibility(
        buildDescriptor({
          tagName: 'div',
          isContentEditable: true,
          contentEditableAttr: 'true',
        })
      )
    ).toEqual({ allowed: true });
    expect(
      evaluateFieldEligibility(
        buildDescriptor({
          tagName: 'div',
          isContentEditable: true,
          contentEditableAttr: 'plaintext-only',
        })
      )
    ).toEqual({ allowed: true });
  });

  it.each([
    'password',
    'email',
    'hidden',
    'tel',
    'number',
    'url',
    'date',
    'file',
    'checkbox',
    'radio',
    'submit',
  ])('bloqueia input type="%s" em modo fail-closed', (blockedType) => {
    const result = evaluateFieldEligibility(
      buildDescriptor({ tagName: 'input', inputType: blockedType })
    );
    expect(result).toEqual({ allowed: false, reason: 'DISALLOWED_INPUT_TYPE' });
  });

  it.each([
    'current-password',
    'new-password',
    'one-time-code',
    'cc-number',
    'cc-csc',
    'cc-exp',
    'section-billing cc-name',
    'webauthn',
    'username',
  ])('bloqueia autocomplete sensível "%s"', (autocomplete) => {
    const result = evaluateFieldEligibility(
      buildDescriptor({ tagName: 'input', inputType: 'text', autocomplete })
    );
    expect(result).toEqual({ allowed: false, reason: 'SENSITIVE_AUTOCOMPLETE' });
  });

  it.each([
    'user_password',
    'userPassword',
    'campo-senha',
    'senhaUsuario',
    'codigo_otp',
    'codigoOtp',
    'token_2fa',
    'cvv-cartao',
    'numero_cartao',
    'Informe seu CPF',
    'CNPJ da empresa',
    'Informe seu RG',
    'numero_rg',
    'campoRg',
    'codigo_pin',
    'userPin',
    'chave-pix',
    'chavepix',
    'pix',
    'api_key_secret',
    'seed_phrase',
    'private_key',
    'dados-pagamento',
  ])('bloqueia atributo sensível "%s"', (attrValue) => {
    const result = evaluateFieldEligibility(
      buildDescriptor({
        tagName: 'input',
        inputType: 'text',
        inspectableAttributes: [attrValue],
      })
    );
    expect(result).toEqual({ allowed: false, reason: 'SENSITIVE_ATTRIBUTE' });
  });

  it.each([
    'Digite para Sérgio',
    'Digite para Jorge',
    'Digite no grupo Recarga',
    'Digite no grupo Campinas',
    'Pergunte alguma coisa',
    'Escreva sua opinião',
    'Typing a message',
    'data-target',
    'data-margin',
    'data-pinned',
    'Conte o que passou',
    'Hotspot Wi-Fi',
    'Não consigo acreditar',
    'Densidade de pixel',
    ':rg:',
    ':rg0:',
    '_r_g_',
    '«rg»',
  ])(
    'não bloqueia falso positivo legítimo "%s" em atributos comuns ou React useId',
    (attrValue) => {
      const result = evaluateFieldEligibility(
        buildDescriptor({
          tagName: 'div',
          isContentEditable: true,
          contentEditableAttr: 'true',
          inspectableAttributes: [attrValue],
        })
      );
      expect(result).toEqual({ allowed: true });
    }
  );

  it('bloqueia campos desabilitados, readonly, ocultos, opt-out, spellcheck=false, código e canvas', () => {
    expect(evaluateFieldEligibility(buildDescriptor({ disabled: true }))).toEqual({
      allowed: false,
      reason: 'DISABLED_OR_READONLY',
    });
    expect(evaluateFieldEligibility(buildDescriptor({ readOnly: true }))).toEqual({
      allowed: false,
      reason: 'DISABLED_OR_READONLY',
    });
    expect(evaluateFieldEligibility(buildDescriptor({ ariaReadOnly: true }))).toEqual({
      allowed: false,
      reason: 'DISABLED_OR_READONLY',
    });
    expect(evaluateFieldEligibility(buildDescriptor({ isVisible: false }))).toEqual({
      allowed: false,
      reason: 'HIDDEN_FIELD',
    });
    expect(evaluateFieldEligibility(buildDescriptor({ hasOptOutAttribute: true }))).toEqual({
      allowed: false,
      reason: 'EXPLICIT_OPT_OUT',
    });
    expect(
      evaluateFieldEligibility(
        buildDescriptor({ tagName: 'input', inputType: 'text', spellcheck: 'false' })
      )
    ).toEqual({
      allowed: false,
      reason: 'SPELLCHECK_DISABLED',
    });
    expect(
      evaluateFieldEligibility(
        buildDescriptor({ tagName: 'input', inputType: 'search', spellcheck: 'false' })
      )
    ).toEqual({
      allowed: false,
      reason: 'SPELLCHECK_DISABLED',
    });
    // Áreas multilinha não-código (ex.: Google Tradutor, DeepL, ProseMirror) são permitidas mesmo com spellcheck="false"
    expect(
      evaluateFieldEligibility(buildDescriptor({ tagName: 'textarea', spellcheck: 'false' }))
    ).toEqual({ allowed: true });
    expect(
      evaluateFieldEligibility(
        buildDescriptor({
          tagName: 'div',
          isContentEditable: true,
          contentEditableAttr: 'true',
          spellcheck: 'false',
        })
      )
    ).toEqual({ allowed: true });
    expect(
      evaluateFieldEligibility(
        buildDescriptor({ tagName: 'textarea', spellcheck: 'false', isInsideCodeEditor: true })
      )
    ).toEqual({
      allowed: false,
      reason: 'CODE_EDITOR',
    });
    expect(evaluateFieldEligibility(buildDescriptor({ isInsideCodeEditor: true }))).toEqual({
      allowed: false,
      reason: 'CODE_EDITOR',
    });
    expect(evaluateFieldEligibility(buildDescriptor({ isInsideCanvasEditor: true }))).toEqual({
      allowed: false,
      reason: 'CANVAS_EDITOR',
    });
  });

  it('bloqueia protocolos não suportados e só permite http em localhost quando habilitado para E2E', () => {
    for (const protocol of ['chrome:', 'edge:', 'about:', 'file:', 'chrome-extension:']) {
      expect(evaluateFieldEligibility(buildDescriptor({ pageProtocol: protocol }))).toEqual({
        allowed: false,
        reason: 'UNSUPPORTED_PROTOCOL',
      });
    }

    expect(
      evaluateFieldEligibility(
        buildDescriptor({ pageProtocol: 'http:', pageHostname: 'exemplo.com' })
      )
    ).toEqual({ allowed: false, reason: 'UNSUPPORTED_PROTOCOL' });

    expect(
      evaluateFieldEligibility(
        buildDescriptor({
          pageProtocol: 'http:',
          pageHostname: '127.0.0.1',
          allowLocalhostHttp: false,
        })
      )
    ).toEqual({ allowed: false, reason: 'UNSUPPORTED_PROTOCOL' });

    expect(
      isSensitiveOrBlockedField(
        buildDescriptor({
          pageProtocol: 'http:',
          pageHostname: '127.0.0.1',
          allowLocalhostHttp: true,
        })
      )
    ).toBe(false);
  });
});
