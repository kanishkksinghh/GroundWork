import { useEffect, useState } from 'react'

interface HealthStatus {
  status: string
  version: string
}

function App() {
  const [health, setHealth] = useState<HealthStatus | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    fetch('/api/health')
      .then(res => res.json())
      .then(data => setHealth(data))
      .catch(err => setError(err.message))
  }, [])

  return (
    <div className="min-h-screen bg-gray-50 flex items-center justify-center">
      <div className="text-center">
        <h1 className="text-4xl font-bold text-gray-900 mb-4">
          Groundwork
        </h1>
        {health && (
          <p className="text-lg text-green-600">
            Backend: {health.status} (v{health.version})
          </p>
        )}
        {error && (
          <p className="text-lg text-red-600">
            Error: {error}
          </p>
        )}
      </div>
    </div>
  )
}

export default App
