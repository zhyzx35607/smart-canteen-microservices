if redis.call('GET', KEYS[1]) ~= 'RESERVED' then return 0 end
local balances = {}
for i = 2, #KEYS do
    local current = tonumber(ARGV[(i - 2) * 3 + 1])
    local replacement = tonumber(ARGV[(i - 2) * 3 + 2])
    local persisted = tonumber(ARGV[(i - 2) * 3 + 3])
    if not current or current < 0 or current % 1 ~= 0 or
        not replacement or replacement < 0 or replacement % 1 ~= 0 or
        not persisted then
        return 0
    end
    local cached = redis.call('GET', KEYS[i])
    local available = (cached and tonumber(cached) or persisted) + current
    if available < replacement or persisted + current < replacement then return 0 end
    balances[i] = available - replacement
end
for i = 2, #KEYS do
    redis.call('SET', KEYS[i], balances[i], 'EX', 604800)
end
return 1
