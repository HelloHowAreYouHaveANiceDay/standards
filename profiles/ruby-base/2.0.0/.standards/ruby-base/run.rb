# Vendored by standards ruby-base. Activate the complete pinned graph before loading RuboCop.
require 'rubygems'

home = ARGV.shift
pins = {}
pins.store(*ARGV.shift.split(':', 2)) until ARGV.first == '--'
ARGV.shift
Gem.use_paths(home, [home, Gem.default_dir])
specs = pins.to_h do |name, version|
  spec = Gem::Specification.find_all_by_name(name, "= #{version}").find do |candidate|
    File.expand_path(candidate.base_dir) == File.expand_path(home)
  end
  abort "standards: missing private gem #{name}:#{version}" unless spec
  [name, spec]
end

# Check every edge, including dependencies that happen to ship with this Ruby.
specs.each_value do |spec|
  spec.runtime_dependencies.each do |dependency|
    version = pins[dependency.name]
    unless version && dependency.requirement.satisfied_by?(Gem::Version.new(version))
      abort "standards: unpinned or incompatible dependency #{spec.name} -> #{dependency}"
    end
  end
end

activated = {}
activate = lambda do |name|
  return if activated[name]

  activated[name] = true
  specs.fetch(name).runtime_dependencies.each { |dependency| activate.call(dependency.name) }
  specs.fetch(name).activate
end
specs.each_key { |name| activate.call(name) }
load File.join(specs.fetch('rubocop').full_gem_path, 'exe', 'rubocop')
