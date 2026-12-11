import type { ImportCandidate } from '../types'
import JSZip from 'jszip'

const transportSignals = /flight|boarding|train|rail|ferry|ticket|transfer|uber|taxi/i
const staySignals = /hotel|airbnb|booking|stay|check.?in|reservation|host|villa|apartment/i
const activitySignals = /museum|tour|theatre|theater|ticket|restaurant|entry|experience|reservation/i

export function classifyImportFile(file: Pick<File, 'name' | 'type' | 'size'>): ImportCandidate {
  const name = file.name
  const lower = name.toLowerCase()
  let proposedAction: ImportCandidate['proposedAction'] = 'keep_unlinked'
  let confidence: ImportCandidate['confidence'] = 'unknown'

  if (transportSignals.test(lower)) {
    proposedAction = 'create_transport'
    confidence = /confirmation|boarding|ticket/.test(lower) ? 'likely' : 'ambiguous'
  } else if (staySignals.test(lower)) {
    proposedAction = 'create_stay'
    confidence = 'likely'
  } else if (activitySignals.test(lower)) {
    proposedAction = 'create_activity'
    confidence = 'likely'
  }

  if (!/pdf|zip|png|jpe?g/i.test(file.type) && !/\.(pdf|zip|png|jpe?g)$/i.test(name)) {
    confidence = 'unknown'
  }

  return {
    id: `candidate-${crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`}`,
    filename: name,
    sourceFileName: name,
    confidence,
    proposedAction,
    extractedSummary: `${Math.round(file.size / 1024)} KB · ${file.type || 'unknown type'} · ${confidence === 'unknown' ? 'Needs manual review' : 'Suggested from filename signals'}`,
    dateHint: extractDateHint(name),
    categoryHint: inferCategoryHint(name),
    entityHint: name.replace(/\.[^.]+$/, ''),
    byteSize: file.size,
  }
}

export async function classifyImportFiles(files: File[]): Promise<ImportCandidate[]> {
  const candidates: ImportCandidate[] = []
  for (const file of files) {
    if (/\.zip$/i.test(file.name) || /zip/i.test(file.type)) {
      candidates.push(...await classifyZipFile(file))
    } else {
      candidates.push(classifyImportFile(file))
    }
  }
  return candidates
}

async function classifyZipFile(file: File) {
  const zip = await JSZip.loadAsync(file)
  return Object.values(zip.files)
    .filter((entry) => !entry.dir && /\.(pdf|png|jpe?g)$/i.test(entry.name))
    .map((entry) => {
      const size = ((entry as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize) ?? 0
      const candidate = classifyImportFile({ name: entry.name.split('/').at(-1) ?? entry.name, type: contentType(entry.name), size })
      return {
        ...candidate,
        sourceFileName: file.name,
        localPath: entry.name,
        extractedSummary: `${Math.round(size / 1024)} KB · from ${file.name} · ${candidate.confidence === 'unknown' ? 'Needs manual review' : 'Suggested from ZIP filename signals'}`,
      }
    })
}

function contentType(name: string) {
  if (/\.pdf$/i.test(name)) return 'application/pdf'
  if (/\.png$/i.test(name)) return 'image/png'
  if (/\.jpe?g$/i.test(name)) return 'image/jpeg'
  return 'application/octet-stream'
}

function extractDateHint(name: string) {
  return name.match(/20\d{2}-\d{2}-\d{2}/)?.[0]
}

function inferCategoryHint(name: string) {
  const lower = name.toLowerCase()
  if (/transport|flight|train|ferry|rental/.test(lower)) return 'Transport'
  if (/hotel|airbnb|suite|villa|booking|stay/.test(lower)) return 'Hotels'
  if (/ticket|tour|museum|gallery|tower|duomo/.test(lower)) return 'Tickets'
  if (/london|eta/.test(lower)) return 'London'
  if (/venice|esenzione/.test(lower)) return 'Venice'
  return undefined
}
