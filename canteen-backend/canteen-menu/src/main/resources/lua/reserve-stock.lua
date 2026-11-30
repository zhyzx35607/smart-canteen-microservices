local state = redis.call('GET', KEYS[1])
if state == 'RESERVED' then return 2 end
if state == 'RESTORED' then return 0 end
local balances = {}
for i = 2, #KEYS do
    local quantity = tonumber(ARGV[(i - 2) * 2 + 1])
    local persisted = tonumber(ARGV[(i - 2) * 2 + 2])
    local cached = redis.call('GET', KEYS[i])
    local available = cached and tonumber(cached) or persisted
    if not quantity or quantity < 1 or quantity % 1 ~= 0 or
        not available or available < quantity or persisted < quantity then
        return 0
    end
    balances[i] = available - quantity
end
for i = 2, #KEYS do
    redis.call('SET', KEYS[i], balances[i], 'EX', 604800)
end
redis.call('SET', KEYS[1], 'RESERVED', 'EX', 604800)
return 1
