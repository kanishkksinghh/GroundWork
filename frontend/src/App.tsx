import { useState } from 'react'

interface Run {
  id: string
  idea: {
    text: string
    target_customer: string
  }
  status: string
}

function App() {
  const [idea, setIdea] = useState('')
  const [targetCustomer, setTargetCustomer] = useState('')
  const [run, setRun] = useState<Run | null>(null)
  const [evidence, setEvidence] = useState('')
  const [loading, setLoading] = useState(false)
  const [painPoints, setPainPoints] = useState<any[]>([])
  const [assumptions, setAssumptions] = useState<any[]>([])
  const [brief, setBrief] = useState('')

  const createRun = async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/runs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `text=${encodeURIComponent(idea)}&target_customer=${encodeURIComponent(targetCustomer)}&mode=sample`
      })
      const data = await res.json()
      setRun(data)
    } catch (e) {
      console.error(e)
    }
    setLoading(false)
  }

  const addEvidence = async () => {
    if (!run) return
    setLoading(true)
    try {
      await fetch(`/api/runs/${run.id}/evidence`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `text=${encodeURIComponent(evidence)}&title=Pasted%20Evidence`
      })
    } catch (e) {
      console.error(e)
    }
    setLoading(false)
  }

  const minePainPoints = async () => {
    if (!run) return
    setLoading(true)
    try {
      const res = await fetch(`/api/runs/${run.id}/mine`, { method: 'POST' })
      const data = await res.json()
      setPainPoints(Array(data.pain_points).fill(null))
      
      const clustersRes = await fetch(`/api/runs/${run.id}/clusters`)
      const clusters = await clustersRes.json()
      clusters.forEach((c: any) => {
        if (c.status === 'pending') {
          fetch(`/api/runs/${run.id}/clusters/${c.id}/decision`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: 'action=keep'
          })
        }
      })
    } catch (e) {
      console.error(e)
    }
    setLoading(false)
  }

  const generateAssumptions = async () => {
    if (!run) return
    setLoading(true)
    try {
      await fetch(`/api/runs/${run.id}/generate-assumptions`, { method: 'POST' })
      const res = await fetch(`/api/runs/${run.id}/assumptions`)
      const data = await res.json()
      setAssumptions(data)
      
      for (const a of data) {
        await fetch(`/api/runs/${run.id}/assumptions/${a.id}/decision`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: `action=accept&reason=Looks%20valid`
        })
      }
    } catch (e) {
      console.error(e)
    }
    setLoading(false)
  }

  const generateBrief = async () => {
    if (!run) return
    setLoading(true)
    try {
      await fetch(`/api/runs/${run.id}/brief`, { method: 'POST' })
      const res = await fetch(`/api/runs/${run.id}/brief`)
      const data = await res.json()
      setBrief(data.markdown)
    } catch (e) {
      console.error(e)
    }
    setLoading(false)
  }

  return (
    <div className="min-h-screen bg-stone-50 text-stone-900">
      <div className="max-w-4xl mx-auto p-8">
        <h1 className="text-4xl font-serif font-bold text-stone-800 mb-8">Groundwork</h1>
        
        {!run ? (
          <div className="space-y-4 bg-white rounded-lg p-6 shadow-sm border border-stone-200">
            <div>
              <label className="block text-sm font-medium mb-2">Your Idea</label>
              <textarea
                className="w-full p-3 border border-stone-300 rounded-lg"
                rows={3}
                value={idea}
                onChange={(e) => setIdea(e.target.value)}
                placeholder="Describe your startup idea..."
              />
            </div>
            <div>
              <label className="block text-sm font-medium mb-2">Target Customer</label>
              <input
                className="w-full p-3 border border-stone-300 rounded-lg"
                value={targetCustomer}
                onChange={(e) => setTargetCustomer(e.target.value)}
                placeholder="Who is this for?"
              />
            </div>
            <button
              onClick={createRun}
              disabled={!idea || !targetCustomer || loading}
              className="w-full py-3 bg-emerald-700 text-white rounded-lg font-medium hover:bg-emerald-800 disabled:opacity-50"
            >
              {loading ? 'Starting...' : 'Try Sample Mode'}
            </button>
          </div>
        ) : (
          <div className="space-y-6">
            <div className="bg-white rounded-lg p-6 shadow-sm border border-stone-200">
              <h2 className="text-xl font-semibold mb-2">Idea: {run.idea.text}</h2>
              <p className="text-stone-600">Target: {run.idea.target_customer}</p>
            </div>

            <div className="bg-white rounded-lg p-6 shadow-sm border border-stone-200">
              <h3 className="font-semibold mb-3">Evidence</h3>
              <textarea
                className="w-full p-3 border border-stone-300 rounded-lg mb-3"
                rows={4}
                value={evidence}
                onChange={(e) => setEvidence(e.target.value)}
                placeholder="Paste customer feedback, reviews, notes..."
              />
              <button
                onClick={addEvidence}
                disabled={!evidence || loading}
                className="py-2 px-4 bg-stone-800 text-white rounded-lg hover:bg-stone-900 disabled:opacity-50"
              >
                Add Evidence
              </button>
            </div>

            <div className="bg-white rounded-lg p-6 shadow-sm border border-stone-200">
              <h3 className="font-semibold mb-3">Extract Pain Points</h3>
              <button
                onClick={minePainPoints}
                disabled={loading}
                className="py-2 px-4 bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 disabled:opacity-50"
              >
                Mine Pain Points
              </button>
              {painPoints.length > 0 && (
                <p className="mt-3 text-emerald-700">Extracted {painPoints.length} pain points</p>
              )}
            </div>

            {painPoints.length > 0 && (
              <div className="bg-white rounded-lg p-6 shadow-sm border border-stone-200">
                <h3 className="font-semibold mb-3">Generate Assumptions</h3>
                <button
                  onClick={generateAssumptions}
                  disabled={loading}
                  className="py-2 px-4 bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 disabled:opacity-50"
                >
                  Generate Assumptions
                </button>
                {assumptions.length > 0 && (
                  <p className="mt-3 text-emerald-700">Created {assumptions.length} assumptions</p>
                )}
              </div>
            )}

            {assumptions.length > 0 && (
              <div className="bg-white rounded-lg p-6 shadow-sm border border-stone-200">
                <h3 className="font-semibold mb-3">Generate Brief</h3>
                <button
                  onClick={generateBrief}
                  disabled={loading}
                  className="py-2 px-4 bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 disabled:opacity-50"
                >
                  Generate Brief
                </button>
              </div>
            )}

            {brief && (
              <div className="bg-white rounded-lg p-6 shadow-sm border border-stone-200">
                <h3 className="font-semibold mb-3">Validation Brief</h3>
                <div className="prose prose-stone max-w-none whitespace-pre-wrap">
                  {brief}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

export default App
