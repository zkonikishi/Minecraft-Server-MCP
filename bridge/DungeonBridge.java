package mcp.dungeon;

import com.google.gson.Gson;
import io.lumine.mythic.bukkit.MythicBukkit;
import java.io.IOException;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.ThreadLocalRandom;
import net.playavalon.mythicdungeons.api.events.dungeon.*;
import net.playavalon.mythicdungeons.api.parents.instances.*;
import org.bukkit.*;
import org.bukkit.entity.*;
import org.bukkit.event.*;
import org.bukkit.event.entity.EntityDeathEvent;
import org.bukkit.inventory.ItemStack;
import org.bukkit.plugin.java.JavaPlugin;

/** Opt-in companion for classic dungeons, one independent run per instance. */
public final class DungeonBridge extends JavaPlugin implements Listener {
    record Wave(String mob, int amount, int dx, int dz) {}
    record Prize(String kind, String item, int amount, int chance) {}
    record Plan(int format, String skill, List<Wave> waves, List<Prize> rewards) {}
    private final Map<String,Plan> plans = new HashMap<>();
    private final Map<AbstractInstance,Run> active = new IdentityHashMap<>();

    @Override public void onEnable() {
        Path dir = getDataFolder().toPath().resolve("plans");
        try {
            Files.createDirectories(dir);
            try (DirectoryStream<Path> files = Files.newDirectoryStream(dir, "*.json")) {
                for (Path f : files) {
                    if (!Files.isRegularFile(f, LinkOption.NOFOLLOW_LINKS) || Files.size(f)>65536)
                        throw new IOException("Invalid plan: " + f);
                    String file = f.getFileName().toString();
                    String name = file.substring(0,file.length()-5).toLowerCase(Locale.ROOT);
                    Plan plan = new Gson().fromJson(Files.readString(f),Plan.class);
                    check(plan.format==1 && plan.skill.matches("MCP_[a-z][a-z0-9_]{0,19}_Complete"));
                    check(!plan.waves.isEmpty() && plan.waves.size()<=12 && plan.rewards.size()<=8);
                    for (Wave w : plan.waves)
                        check(w.mob.matches("[a-zA-Z][a-zA-Z0-9_]{0,47}") && w.amount>=1 && w.amount<=16
                              && Set.of(3,12,21).contains(w.dx) && w.dz==0);
                    for (Prize p : plan.rewards)
                        check(Set.of("vanilla","relic").contains(p.kind) && p.item.matches("[a-zA-Z][a-zA-Z0-9_]{0,47}")
                              && p.amount>=1 && p.amount<=64 && p.chance>=1 && p.chance<=100);
                    check(plans.putIfAbsent(name,plan)==null);
                }
            }
        } catch(Exception ex) { throw new IllegalStateException("Check MCPDungeonBridge/plans", ex); }
        getServer().getPluginManager().registerEvents(this,this);
        getLogger().info("Enabled plans: "+plans.keySet());
    }
    static void check(boolean pass) {
        if(!pass) throw new IllegalArgumentException("Unsupported or incomplete plan");
    }
    @Override public void onDisable() {
        for (Run r : new ArrayList<>(active.values())) r.stop();
        active.clear();
    }
    @EventHandler public void start(DungeonStartEvent e) {
        if (!(e.getInstance() instanceof InstancePlayable instance) || active.containsKey(instance)) return;
        String name = instance.getDungeon().getWorldName().toLowerCase(Locale.ROOT);
        Plan plan = plans.get(name);
        if (plan == null) return;
        var config = instance.getDungeon().getConfig();
        if (config.getBoolean("General.Lobby.Enabled") || config.getBoolean("General.LootCooldown.Enabled")
                || !config.getBoolean("General.KeepInventoryOnEnter",true)) {
            getLogger().warning("Skipped "+name+": requires no lobby, no loot cooldown and retained inventory");
            return;
        }
        Run r = new Run(instance,plan);
        active.put(instance,r);
        r.later(20);
    }
    @EventHandler(priority=EventPriority.MONITOR,ignoreCancelled=true)
    public void dispose(DungeonDisposeEvent e) {
        AbstractInstance instance=e.getInstance();
        if (Bukkit.isPrimaryThread()) forget(instance);
        else if (isEnabled()) Bukkit.getScheduler().runTask(this, () -> forget(instance));
    }
    private void forget(AbstractInstance instance) {
        Run r=active.remove(instance);
        if(r!=null) r.stop();
    }
    @EventHandler(priority=EventPriority.MONITOR,ignoreCancelled=true)
    public void death(EntityDeathEvent e) {
        UUID id=e.getEntity().getUniqueId();
        for(Run r : active.values()){
            if(r.alive.remove(id)!=null && r.alive.isEmpty()) r.later(10);
        }
    }
    @EventHandler(priority=EventPriority.MONITOR) public void finish(PlayerFinishDungeonEvent e) {
        Run r=active.get(e.getInstance());
        if(r!=null && r.completing) r.pay(e.getPlayer());
    }
    private final class Run {
        final InstancePlayable instance;
        final Plan plan;
        final Map<UUID,LivingEntity> alive=new HashMap<>();
        final Set<UUID> paid=new HashSet<>();
        int index;
        boolean completing,stopped;
        Run(InstancePlayable instance,Plan plan){this.instance=instance;this.plan=plan;}
        void stop(){
            stopped=true;
            for(LivingEntity entity:new ArrayList<>(alive.values())) if(entity.isValid()) entity.remove();
            alive.clear();
        }
        void later(long ticks) {
            Bukkit.getScheduler().runTaskLater(DungeonBridge.this, () -> {
                if(stopped || active.get(instance)!=this) return;
                try { advance(); }
                catch(Exception ex) {
                    instance.messagePlayers("Encounter failed. Leave and contact the server administrator.");
                    stop();
                    getLogger().log(java.util.logging.Level.SEVERE,"Encounter stopped; check plan and dependencies",ex);
                }
            },ticks);
        }
        ItemStack item(Prize p){
            ItemStack stack=p.kind.equals("relic")
                ? MythicBukkit.inst().getItemManager().getItemStack(p.item,p.amount)
                : new ItemStack(Material.valueOf(p.item),p.amount);
            check(stack!=null && !stack.getType().isAir());
            return stack;
        }
        void advance() throws Exception {
            if(instance.isDungeonFinished() || !alive.isEmpty() || completing) return;
            var mm=MythicBukkit.inst();
            var players=instance.getLivingPlayers();
            if(players.isEmpty()){stop();return;}
            if(index==0) {
                for(Wave w:plan.waves) check(mm.getMobManager().getMythicMob(w.mob).isPresent());
                for(Prize p:plan.rewards) item(p);
                check(mm.getSkillManager().getSkill(plan.skill).isPresent());
            }
            if(index==plan.waves.size()){
                completing=true;
                check(mm.getAPIHelper().castSkill(players.getFirst().getPlayer(),plan.skill));
                getLogger().info("Finish requested; paid="+paid.size());
                Bukkit.getScheduler().runTaskLater(DungeonBridge.this, () -> {
                    if(!stopped && paid.isEmpty())
                        getLogger().warning("No completion event received. Check the MythicDungeons integration.");
                },40);
                return;
            }
            Wave w=plan.waves.get(index++);
            Location pos=instance.getStartLoc().clone().add(w.dx,0,w.dz);
            check(pos.getWorld()==instance.getInstanceWorld());
            int[] xs={0,1,-1}, zs={0,1,2,-2,-1};
            for(int i=0;i<w.amount;i++){
                Location at=pos.clone().add(i==15?-2:xs[i%3],0,zs[(i/3)%5]);
                check(at.getBlock().isPassable() && at.clone().add(0,1,0).getBlock().isPassable());
                Entity mob=mm.getAPIHelper().spawnMythicMob(w.mob,at);
                check(mob instanceof LivingEntity && mob.isValid());
                LivingEntity living=(LivingEntity)mob;
                living.setRemoveWhenFarAway(false);
                alive.put(living.getUniqueId(),living);
            }
            instance.messagePlayers("Wave "+index+"/"+plan.waves.size()+" · "+w.amount);
            getLogger().info("Wave "+index+" spawned="+alive.size());
        }
        void pay(Player player) {
            if(stopped || player==null || !paid.add(player.getUniqueId())) return;
            for(Prize p:plan.rewards){
                if(ThreadLocalRandom.current().nextInt(100)>=p.chance) continue;
                for(ItemStack extra:player.getInventory().addItem(item(p)).values()){
                    var drop=player.getWorld().dropItem(player.getLocation(),extra);
                    drop.setOwner(player.getUniqueId());
                }
            }
            getLogger().info("Reward processed for participant "+paid.size());
        }
    }
}
