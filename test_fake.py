import asyncio
from app.llm.client import FakeLLM
from app.schemas import Idea

fake = FakeLLM()
fake.queue_response('{"text": "fenced", "target_customer": "dev"}')
print('Queue after add:', fake.responses)
result = asyncio.run(fake.complete('sys', 'user', 0.7))
print('Result:', result)
print('Queue after consume:', fake.responses)
