import { describe, expect, it } from 'vitest'
import { parseSpreadsheetId, requiredSheetTabs, validateSheetTabs } from './sheets'

describe('sheet utilities', () => {
  it('parses spreadsheet ids from urls', () => {
    expect(parseSpreadsheetId('https://docs.google.com/spreadsheets/d/sample-sheet-id/edit')).toBe('sample-sheet-id')
  })

  it('validates required tabs and treats prep tasks as P1', () => {
    const readiness = validateSheetTabs(requiredSheetTabs)
    expect(readiness.ok).toBe(true)
    expect(readiness.missingP1Tabs).toEqual(['App_Prep_Tasks'])
  })
})
