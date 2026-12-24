import {readFileSync,writeFileSync} from 'node:fs';
import {join,resolve,relative} from 'node:path';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
// Only modify the disposable build made by New-XboxReadTrial. No hook in the app.
const root=fileURLToPath(new URL('../../../../.private/seek-net/',import.meta.url));
const dir=resolve(process.argv[2]);
assert(/^ab-[a-z0-9]+\/build\/src\/NoiraPlayer\.Native\/Media$/i.test(relative(root,dir).replaceAll('\\','/')));
const file=f=>join(dir,f+'.h');
function change(name,pairs){
 let s=readFileSync(file(name),'utf8');
 for(const [a,b] of pairs){
  assert.equal(s.split(a).length,2,a);
  s=s.replace(a,()=>b);
 }
 writeFileSync(file(name),s);
}
change('MediaReadAhead',[
 ['#include "ReadAheadBlocks.h"','#include "NetworkTrial.h"\n#include "ReadAheadBlocks.h"'],
 ['int64_t Left;', 'int64_t Left;\n            int64_t Position = Trial::end - Left;\n            Trial::Clock::time_point due{};'],
 ['auto read = stream.ReadAsync',`auto pos = state->Position;
                    if (!Trial::fired && pos < Trial::cut)
                        count = static_cast<uint32_t>((std::min<int64_t>)(count, Trial::cut - pos));
                    if (pos == Trial::cut && !Trial::fired)
                    {
                        uint32_t stock;
                        {
                            std::lock_guard lock(state->Mutex);
                            if (state->Stopped) co_return;
                            if (Trial::fired.exchange(true)) throw winrt::hresult_error(E_FAIL);
                            stock = state->Blocks.Used();
                        }
                        Trial::Log("fault", pos, stock, state->Signals->Presented ? 1 : 0);
                        if (!Trial::pause) { stream.Close(); throw winrt::hresult_error(E_FAIL); }
                        co_await winrt::resume_after(std::chrono::milliseconds(Trial::pause));
                    }
                    auto read = stream.ReadAsync`],
 ['auto n = part.Length();',`auto n = part.Length();
                    if (Trial::rate)
                    {
                        auto now = Trial::Clock::now();
                        state->due = (std::max)(state->due, now - std::chrono::milliseconds(20)) +
                            std::chrono::microseconds(n * 8LL / Trial::rate);
                        if (state->due > now + std::chrono::milliseconds(3))
                            co_await winrt::resume_after(std::chrono::duration_cast<winrt::Windows::Foundation::TimeSpan>(state->due-now));
                    }
                    state->Position += n;`],
 [readFileSync(file('MediaReadAhead'),'utf8').match(/~MediaReadAhead\(\)\s*\{/)[0], '~MediaReadAhead() { auto row = Snapshot(); Trial::Log("stock", row.Downloaded, row.Available, row.Peak); ']
]);
if(readFileSync(file('MediaReadAhead'),'utf8').includes('PrimeForSeek')){
 change('MediaReadAhead',[
  ['if (!target) return;', 'Trial::Log("supply", s.Downloaded, s.ReadUs, s.Signals->BitRate.load());\n            Trial::Log("reserve", target, s.Blocks.Used(), s.Target);\n            if (!target) return;']
 ]);
}
const sec=readFileSync(file('SecureMediaStream'),'utf8');
change('SecureMediaStream',[
 ['m_client = CreateClient();','Trial::Init();\n            m_client = CreateClient();'],
 ['HttpRequestMessage request(HttpMethod::Get(), m_uri);','Trial::Log("get", offset);\n            Trial::due = Trial::Clock::now() + std::chrono::milliseconds(Trial::latency);\n            HttpRequestMessage request(HttpMethod::Get(), m_uri);'],
 ['auto status = response.StatusCode();','std::this_thread::sleep_until(Trial::due);\n            auto status = response.StatusCode();'],
 ['m_responseEnd = end;', 'Trial::end = end;\n            Trial::Log("open", offset, strong, end);\n            m_responseEnd = end;'],
 ...(sec.includes('m_historyRemaining = history;')?[['m_historyRemaining = history;', 'Trial::Log("history", position, history, SeekHistory::Total());\n                        m_historyRemaining = history;']]:[]),
 ...(sec.includes('m_prefix = std::move(saved);')?[['m_prefix = std::move(saved);','Trial::Log("reuse", position, m_savedEnd-position);\n                    m_prefix = std::move(saved);']]:[]),
 ...(sec.includes('m_preparedOffset = offset;')?[['m_preparedOffset = offset;', 'Trial::Log("prepare", offset);\n            m_preparedOffset = offset;']]:[])
]);